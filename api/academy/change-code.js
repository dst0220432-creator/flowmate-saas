/**
 * 학원 코드 변경 API
 * POST /api/academy/change-code
 *
 * 1. 등록된 전화번호로 인증 코드 발송
 * 2. 인증 코드 확인 후 코드 변경
 * 3. 모든 학생 ID(localId) 업데이트
 */
import { db, collections, isFirebaseInitialized, FieldValue } from '../_core/firebase.js';
import { sendSMS, generateVerifyCode } from '../_core/sms.js';
import { setVerificationCode, verifyCode as verifyStoredCode } from '../_core/verification.js';
import { logError } from '../_core/logger.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }

  if (!isFirebaseInitialized()) {
    return res.status(500).json({ ok: false, error: 'SERVER_CONFIG_ERROR' });
  }

  try {
    const { action, academyId, newCode, phone, verificationCode } = req.body || {};

    if (!academyId) {
      return res.status(400).json({ ok: false, error: 'MISSING_ACADEMY_ID' });
    }

    // 학원 정보 조회
    const academyDoc = await collections.academies().doc(academyId).get();
    if (!academyDoc.exists) {
      return res.status(404).json({ ok: false, error: 'ACADEMY_NOT_FOUND' });
    }

    const academy = { id: academyDoc.id, ...academyDoc.data() };

    // Step 1: 인증 코드 발송 요청
    if (action === 'request_verification') {
      // 등록된 전화번호 확인
      if (academy.phone !== phone) {
        return res.status(400).json({
          ok: false,
          error: 'PHONE_MISMATCH',
          message: '등록된 전화번호와 일치하지 않습니다',
        });
      }

      // 인증 코드 생성 (6자리)
      const code = generateVerifyCode();
      const key = `${academyId}_code_change`;

      // 인증코드 저장 (환경에 따라 메모리 또는 Firestore)
      await setVerificationCode(key, { code, phone, academyId });

      // SMS 발송
      const message = `[Flow Mate] 학원 코드 변경 인증번호: ${code}\n5분 내에 입력해주세요.`;
      const smsResult = await sendSMS(phone, message);

      return res.status(200).json({
        ok: true,
        message: '인증번호가 발송되었습니다',
        // 개발 모드에서만 코드 반환
        ...(smsResult.devMode && { _devCode: code }),
      });
    }

    // Step 2: 코드 변경 실행
    if (action === 'change_code') {
      if (!newCode || !verificationCode) {
        return res.status(400).json({
          ok: false,
          error: 'MISSING_FIELDS',
          message: '새 학원 코드와 인증번호를 입력해주세요',
        });
      }

      // 새 코드 유효성 검사
      if (!/^[A-Z]{2,10}$/.test(newCode)) {
        return res.status(400).json({
          ok: false,
          error: 'INVALID_CODE_FORMAT',
          message: '학원 코드는 2~10자 영문 대문자만 가능합니다',
        });
      }

      // 중복 확인
      const existingAcademy = await collections.academies()
        .where('code', '==', newCode)
        .get();

      if (!existingAcademy.empty) {
        const existing = existingAcademy.docs[0];
        if (existing.id !== academyId) {
          return res.status(400).json({
            ok: false,
            error: 'CODE_EXISTS',
            message: '이미 사용 중인 학원 코드입니다',
          });
        }
      }

      // 인증 코드 확인 (환경에 따라 메모리 또는 Firestore)
      const key = `${academyId}_code_change`;
      const verifyResult = await verifyStoredCode(key, verificationCode);

      if (!verifyResult.ok) {
        return res.status(400).json({
          ok: false,
          error: verifyResult.error,
          message: verifyResult.message,
        });
      }

      const oldCode = academy.code;

      // 트랜잭션으로 코드 변경
      const batch = db.batch();

      // 1. 학원 코드 변경
      batch.update(collections.academies().doc(academyId), {
        code: newCode,
        updatedAt: FieldValue.serverTimestamp(),
      });

      // 2. 등록(enrollment)의 localId 업데이트
      const enrollmentsSnap = await collections.enrollments(academyId).get();

      const updatedStudents = [];
      for (const doc of enrollmentsSnap.docs) {
        const enrollment = doc.data();
        const oldLocalId = enrollment.localId;

        if (oldLocalId && oldLocalId.startsWith(oldCode + '-')) {
          const newLocalId = oldLocalId.replace(oldCode + '-', newCode + '-');

          batch.update(collections.enrollments(academyId).doc(doc.id), {
            localId: newLocalId,
            updatedAt: FieldValue.serverTimestamp(),
          });

          // 3. auth_mappings 업데이트
          const oldMappingRef = collections.authMappings().doc(`local_${oldLocalId}`);
          const oldMappingDoc = await oldMappingRef.get();

          if (oldMappingDoc.exists) {
            const mappingData = oldMappingDoc.data();

            // 새 매핑 생성
            batch.set(collections.authMappings().doc(`local_${newLocalId}`), {
              ...mappingData,
              updatedAt: FieldValue.serverTimestamp(),
            });

            // 기존 매핑 삭제
            batch.delete(oldMappingRef);
          }

          updatedStudents.push({
            studentName: enrollment.studentName,
            oldLocalId,
            newLocalId,
          });
        }
      }

      await batch.commit();

      // 인증 코드는 verifyStoredCode에서 이미 삭제됨

      return res.status(200).json({
        ok: true,
        message: '학원 코드가 변경되었습니다',
        oldCode,
        newCode,
        updatedStudents,
      });
    }

    return res.status(400).json({
      ok: false,
      error: 'INVALID_ACTION',
      message: 'action은 request_verification 또는 change_code여야 합니다',
    });

  } catch (error) {
    logError('Change code error', error, { academyId });
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}

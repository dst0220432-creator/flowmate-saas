/**
 * 학생 관리 API
 * GET /api/academy/students - 학생 목록 조회 (강사는 담당반 학생만)
 * POST /api/academy/students - 학생 등록 (관리자만)
 * PATCH /api/academy/students - 학생 수정 (관리자만, 강사는 메모만)
 * DELETE /api/academy/students?id=... - 학생 삭제 (관리자만)
 */
import { db, collections, FieldValue, isFirebaseInitialized } from '../_core/firebase.js';
import { verifyToken, hashPassword, getTeacherClassIds } from '../_core/auth.js';
import { logError, logInfo } from '../_core/logger.js';

/**
 * 랜덤 비밀번호 생성 (6자리 숫자+영문 조합)
 */
function generateRandomPassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789'; // 혼동 문자 제외 (0,1,i,l,o)
  let password = '';
  for (let i = 0; i < 6; i++) {
    password += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return password;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (!isFirebaseInitialized()) {
    return res.status(500).json({ ok: false, error: 'SERVER_CONFIG_ERROR' });
  }

  // 인증 확인
  const auth = await verifyToken(req);
  if (!auth.ok) {
    return res.status(401).json({ ok: false, error: auth.error || 'UNAUTHORIZED' });
  }

  const user = auth.user;
  if (!['superadmin', 'academy_admin', 'teacher'].includes(user.type)) {
    return res.status(403).json({ ok: false, error: 'NOT_AUTHORIZED' });
  }

  const academyId = user.academyId;
  if (!academyId && user.type !== 'superadmin') {
    return res.status(400).json({ ok: false, error: 'NO_ACADEMY_ID' });
  }

  // 강사의 담당 반 목록 조회
  const allowedClassIds = await getTeacherClassIds(user);
  const isAdmin = allowedClassIds === null; // null = 관리자 (제한 없음)

  try {
    // GET: 학생 목록 조회
    if (req.method === 'GET') {
      const { classId, status = 'active' } = req.query || {};

      // 강사가 특정 반을 요청한 경우, 담당 반인지 확인
      if (!isAdmin && classId && !allowedClassIds.includes(classId)) {
        return res.status(403).json({ ok: false, error: 'NOT_YOUR_CLASS', message: '담당 반이 아닙니다' });
      }

      let query = collections.enrollments(academyId);

      if (status !== 'all') {
        query = query.where('status', '==', status);
      }

      if (classId) {
        query = query.where('classIds', 'array-contains', classId);
      }

      // 인덱스 없이 작동하도록 orderBy 제거, 메모리에서 정렬
      const enrollmentsSnap = await query.get();

      let students = enrollmentsSnap.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));

      // 강사는 담당 반의 학생만 필터링
      if (!isAdmin && allowedClassIds.length > 0) {
        students = students.filter(s => {
          const studentClassIds = s.classIds || [];
          return studentClassIds.some(cid => allowedClassIds.includes(cid));
        });
      } else if (!isAdmin && allowedClassIds.length === 0) {
        students = []; // 담당 반이 없는 강사
      }

      // 이름순 정렬 (메모리)
      students.sort((a, b) => (a.studentName || '').localeCompare(b.studentName || '', 'ko'));

      return res.status(200).json({ ok: true, students, isAdmin });
    }

    // POST: 학생 등록 (관리자만)
    if (req.method === 'POST') {
      if (!isAdmin) {
        return res.status(403).json({ ok: false, error: 'ADMIN_ONLY', message: '관리자만 학생을 등록할 수 있습니다' });
      }
      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { body = {}; }
      }

      // 일괄 등록
      if (body.action === 'bulk_import') {
        return handleBulkImport(body, academyId, res);
      }

      const { studentName, parentPhone, classIds, birth, grade, school, memo } = body;

      if (!studentName || !parentPhone) {
        return res.status(400).json({
          ok: false,
          error: 'MISSING_FIELDS',
          message: '학생 이름과 학부모 전화번호는 필수입니다'
        });
      }

      // 입력 유효성 검사
      const studentNameStr = String(studentName).trim();
      if (studentNameStr.length < 1 || studentNameStr.length > 50) {
        return res.status(400).json({
          ok: false,
          error: 'INVALID_STUDENT_NAME',
          message: '학생 이름은 1-50자 사이여야 합니다'
        });
      }

      // 전화번호 정리 및 검사
      const phoneClean = String(parentPhone).replace(/[^0-9]/g, '');
      if (phoneClean.length < 10 || phoneClean.length > 11) {
        return res.status(400).json({
          ok: false,
          error: 'INVALID_PHONE',
          message: '유효한 전화번호를 입력해주세요 (10-11자리)'
        });
      }
      const phone8 = phoneClean.slice(-8);

      // classIds 검사
      if (classIds !== undefined && !Array.isArray(classIds)) {
        return res.status(400).json({
          ok: false,
          error: 'INVALID_CLASS_IDS',
          message: 'classIds는 배열이어야 합니다'
        });
      }

      // 학년 검사 (선택)
      const validGrades = ['초1', '초2', '초3', '초4', '초5', '초6', '중1', '중2', '중3', '고1', '고2', '고3', null, undefined, ''];
      if (grade && !validGrades.includes(grade)) {
        return res.status(400).json({
          ok: false,
          error: 'INVALID_GRADE',
          message: '유효한 학년을 입력해주세요'
        });
      }

      // 학교명/메모 길이 검사
      if (school && String(school).length > 100) {
        return res.status(400).json({
          ok: false,
          error: 'SCHOOL_TOO_LONG',
          message: '학교명은 100자 이내여야 합니다'
        });
      }
      if (memo && String(memo).length > 500) {
        return res.status(400).json({
          ok: false,
          error: 'MEMO_TOO_LONG',
          message: '메모는 500자 이내여야 합니다'
        });
      }

      // 학원 정보 조회 (코드 필요)
      const academyDoc = await collections.academies().doc(academyId).get();
      if (!academyDoc.exists) {
        return res.status(404).json({ ok: false, error: 'ACADEMY_NOT_FOUND' });
      }
      const academyCode = academyDoc.data().code;
      const academyName = academyDoc.data().name;

      // 비밀번호 사전 생성 (트랜잭션 외부 - CPU 작업)
      const studentPassword = generateRandomPassword();
      const { hash: studentHash, salt: studentSalt } = hashPassword(studentPassword);
      const parentPassword = generateRandomPassword();
      const { hash: parentHash, salt: parentSalt } = hashPassword(parentPassword);

      // 트랜잭션으로 학생 등록 (Race Condition 방지)
      let enrollmentId, localId, parentCreated = false;

      try {
        const result = await db.runTransaction(async (transaction) => {
          // 1. 기존 학생 수 조회 (트랜잭션 내)
          const existingSnap = await transaction.get(
            collections.enrollments(academyId).where('parentPhone', '==', phoneClean)
          );
          const seq = String(existingSnap.size + 1).padStart(2, '0');
          const generatedLocalId = `${academyCode}-${phone8}-${seq}`;

          // 2. localId 중복 체크
          const localIdMapping = await transaction.get(
            collections.authMappings().doc(`local_${generatedLocalId}`)
          );
          if (localIdMapping.exists) {
            throw new Error('LOCALID_ALREADY_EXISTS');
          }

          // 3. 학부모 문서 확인
          const parentRef = collections.parents().doc(phoneClean);
          const parentDoc = await transaction.get(parentRef);
          const isNewParent = !parentDoc.exists;

          // 4. 문서 참조 생성
          const enrollmentRef = collections.enrollments(academyId).doc();
          const studentUserRef = collections.users().doc();

          // 5. enrollment 생성
          transaction.set(enrollmentRef, {
            studentName: studentNameStr,
            parentPhone: phoneClean,
            phone4: phoneClean.slice(-4),
            localId: generatedLocalId,
            classIds: classIds || [],
            birth: birth || null,
            grade: grade || null,
            school: school || null,
            memo: memo || '',
            status: 'active',
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp()
          });

          // 6. 학부모 문서 생성/업데이트
          if (isNewParent) {
            const parentUserRef = collections.users().doc();

            transaction.set(parentRef, {
              phone1: phoneClean,
              name: body.parentName ? String(body.parentName).trim().substring(0, 50) : `${studentNameStr} 학부모`,
              academies: [{ academyId, academyName }],
              tempPassword: true,
              createdAt: FieldValue.serverTimestamp()
            });

            transaction.set(parentUserRef, {
              type: 'parent',
              parentId: phoneClean,
              passwordHash: parentHash,
              passwordSalt: parentSalt,
              status: 'active',
              createdAt: FieldValue.serverTimestamp()
            });

            transaction.set(collections.authMappings().doc(`phone_${phoneClean}`), {
              userId: parentUserRef.id,
              type: 'parent',
              createdAt: FieldValue.serverTimestamp()
            });
          } else {
            const parentData = parentDoc.data();
            const academyExists = parentData.academies?.some(a => a.academyId === academyId);
            if (!academyExists) {
              transaction.update(parentRef, {
                academies: FieldValue.arrayUnion({ academyId, academyName })
              });
            }
          }

          // 7. 학생 계정 생성
          transaction.set(studentUserRef, {
            type: 'student',
            studentId: enrollmentRef.id,
            parentId: phoneClean,
            academyId,
            passwordHash: studentHash,
            passwordSalt: studentSalt,
            status: 'active',
            createdAt: FieldValue.serverTimestamp()
          });

          // 8. student auth_mapping
          transaction.set(collections.authMappings().doc(`local_${generatedLocalId}`), {
            userId: studentUserRef.id,
            type: 'student',
            createdAt: FieldValue.serverTimestamp()
          });

          return {
            enrollmentId: enrollmentRef.id,
            localId: generatedLocalId,
            parentCreated: isNewParent
          };
        });

        enrollmentId = result.enrollmentId;
        localId = result.localId;
        parentCreated = result.parentCreated;
      } catch (error) {
        if (error.message === 'LOCALID_ALREADY_EXISTS') {
          return res.status(409).json({
            ok: false,
            error: 'LOCALID_CONFLICT',
            message: '학생 ID 생성 중 충돌이 발생했습니다. 다시 시도해주세요.'
          });
        }
        throw error;
      }

      // SMS 발송 (트랜잭션 외부 - 비동기)
      let smsWarning = null;
      try {
        const { sendSMS } = await import('../_core/sms.js');
        let message = `[${academyName}] ${studentNameStr} 학생 계정이 생성되었습니다.\n로그인 ID: ${localId}\n임시 비밀번호: ${studentPassword}`;
        if (parentCreated) {
          message += `\n\n학부모 계정\n로그인: ${phoneClean}\n임시 비밀번호: ${parentPassword}`;
        }
        message += '\n첫 로그인 후 비밀번호를 변경해주세요.';
        await sendSMS(phoneClean, message);
      } catch (smsError) {
        logError('SMS send error', smsError, { enrollmentId });
        smsWarning = 'SMS 발송에 실패했습니다. 학생에게 직접 로그인 정보를 전달해주세요.';
      }

      const response = {
        ok: true,
        enrollmentId,
        localId,
        message: '학생이 등록되었습니다',
        credentials: {
          studentId: localId,
          studentPassword,
          ...(parentCreated && { parentPhone: phoneClean, parentPassword }),
        },
      };

      if (smsWarning) {
        response.warnings = [smsWarning];
      }

      return res.status(201).json(response);
    }

    // PATCH: 학생 수정 (관리자는 전체, 강사는 메모만)
    if (req.method === 'PATCH') {
      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { body = {}; }
      }

      const { id, ...updates } = body;

      if (!id) {
        return res.status(400).json({ ok: false, error: 'MISSING_ID' });
      }

      const enrollmentRef = collections.enrollments(academyId).doc(id);
      const enrollmentDoc = await enrollmentRef.get();

      if (!enrollmentDoc.exists) {
        return res.status(404).json({ ok: false, error: 'STUDENT_NOT_FOUND' });
      }

      // 강사는 담당 반의 학생만 수정 가능
      if (!isAdmin) {
        const studentClassIds = enrollmentDoc.data().classIds || [];
        const hasAccess = studentClassIds.some(cid => allowedClassIds.includes(cid));
        if (!hasAccess) {
          return res.status(403).json({ ok: false, error: 'NOT_YOUR_STUDENT', message: '담당 반의 학생이 아닙니다' });
        }
      }

      // 허용된 필드 (관리자 vs 강사)
      const adminFields = ['studentName', 'classIds', 'birth', 'grade', 'school', 'memo', 'status', 'discountIds'];
      const teacherFields = ['memo', 'classIds']; // 강사는 메모와 반 배정 수정 가능
      const allowedFields = isAdmin ? adminFields : teacherFields;

      // 강사가 classIds를 수정하는 경우, 담당 반만 추가/제거 가능
      if (!isAdmin && updates.classIds !== undefined) {
        const currentClassIds = enrollmentDoc.data().classIds || [];
        const newClassIds = updates.classIds || [];

        // 강사가 담당하지 않는 반은 유지
        const nonTeacherClassIds = currentClassIds.filter(cid => !allowedClassIds.includes(cid));

        // 강사가 추가하려는 반 중 담당 반만 허용
        const validAdditions = newClassIds.filter(cid => allowedClassIds.includes(cid));

        // 최종 classIds = 담당하지 않는 반(유지) + 새로 설정한 담당 반
        updates.classIds = [...new Set([...nonTeacherClassIds, ...validAdditions])];
      }

      const updateData = { updatedAt: FieldValue.serverTimestamp() };

      // 입력 유효성 검사 및 정제
      for (const field of allowedFields) {
        if (updates[field] !== undefined) {
          let value = updates[field];

          // 필드별 유효성 검사
          switch (field) {
            case 'studentName':
              value = String(value).trim();
              if (value.length < 1 || value.length > 50) {
                return res.status(400).json({
                  ok: false,
                  error: 'INVALID_STUDENT_NAME',
                  message: '학생 이름은 1-50자 사이여야 합니다'
                });
              }
              break;
            case 'classIds':
              if (!Array.isArray(value)) {
                return res.status(400).json({
                  ok: false,
                  error: 'INVALID_CLASS_IDS',
                  message: 'classIds는 배열이어야 합니다'
                });
              }
              break;
            case 'grade':
              const validGrades = ['초1', '초2', '초3', '초4', '초5', '초6', '중1', '중2', '중3', '고1', '고2', '고3', null, ''];
              if (value && !validGrades.includes(value)) {
                return res.status(400).json({
                  ok: false,
                  error: 'INVALID_GRADE',
                  message: '유효한 학년을 입력해주세요'
                });
              }
              break;
            case 'school':
              if (value && String(value).length > 100) {
                return res.status(400).json({
                  ok: false,
                  error: 'SCHOOL_TOO_LONG',
                  message: '학교명은 100자 이내여야 합니다'
                });
              }
              value = value ? String(value).trim() : value;
              break;
            case 'memo':
              if (value && String(value).length > 500) {
                return res.status(400).json({
                  ok: false,
                  error: 'MEMO_TOO_LONG',
                  message: '메모는 500자 이내여야 합니다'
                });
              }
              value = value ? String(value).trim() : value;
              break;
            case 'status':
              const validStatuses = ['active', 'inactive', 'graduated'];
              if (!validStatuses.includes(value)) {
                return res.status(400).json({
                  ok: false,
                  error: 'INVALID_STATUS',
                  message: '유효한 상태값을 입력해주세요'
                });
              }
              break;
          }

          updateData[field] = value;
        }
      }

      await enrollmentRef.update(updateData);

      return res.status(200).json({ ok: true });
    }

    // DELETE: 학생 삭제 (관리자만)
    // Cascade: enrollment + users + auth_mappings 모두 비활성화
    if (req.method === 'DELETE') {
      if (!isAdmin) {
        return res.status(403).json({ ok: false, error: 'ADMIN_ONLY', message: '관리자만 학생을 삭제할 수 있습니다' });
      }

      const id = req.query?.id || req.body?.id;

      if (!id) {
        return res.status(400).json({ ok: false, error: 'MISSING_ID' });
      }

      // 학생 enrollment 조회
      const enrollmentRef = collections.enrollments(academyId).doc(id);
      const enrollmentDoc = await enrollmentRef.get();

      if (!enrollmentDoc.exists) {
        return res.status(404).json({ ok: false, error: 'STUDENT_NOT_FOUND' });
      }

      const enrollmentData = enrollmentDoc.data();
      const localId = enrollmentData.localId;

      // 트랜잭션으로 연관 데이터 모두 비활성화 (데이터 무결성)
      await db.runTransaction(async (transaction) => {
        // 1. enrollment 비활성화
        transaction.update(enrollmentRef, {
          status: 'inactive',
          deletedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        // 2. 학생 auth_mapping 조회 및 삭제
        if (localId) {
          const authMappingRef = collections.authMappings().doc(`local_${localId}`);
          const authMappingDoc = await transaction.get(authMappingRef);

          if (authMappingDoc.exists) {
            const mappingData = authMappingDoc.data();

            // 3. 학생 users 계정 비활성화
            if (mappingData.userId) {
              const userRef = collections.users().doc(mappingData.userId);
              transaction.update(userRef, {
                status: 'deleted',
                deletedAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp(),
              });
            }

            // 4. auth_mapping 삭제 (로그인 불가하도록)
            transaction.delete(authMappingRef);
          }
        }
      });

      // 감사 로그 기록
      const { logAudit } = await import('../_core/logger.js');
      await logAudit('student_delete', {
        userId: user.id,
        userType: user.type,
        academyId,
        targetId: id,
        targetType: 'student',
        details: {
          studentName: enrollmentData.studentName,
          localId: localId || null,
          parentPhone: enrollmentData.parentPhone ? `***${enrollmentData.parentPhone.slice(-4)}` : null,
        },
      });

      return res.status(200).json({ ok: true, message: '학생이 삭제되었습니다' });
    }

    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });

  } catch (error) {
    logError('Students API error', error, { academyId, method: req.method });
    return res.status(500).json({ ok: false, error: 'SERVER_ERROR' });
  }
}

/**
 * 학생 일괄 등록 처리
 * students: [{ studentName, parentPhone, classIds?, birth?, grade?, school?, memo? }]
 */
async function handleBulkImport(body, academyId, res) {
  const { students, skipSms = false } = body;

  if (!Array.isArray(students) || students.length === 0) {
    return res.status(400).json({
      ok: false,
      error: 'INVALID_DATA',
      message: '학생 배열이 필요합니다',
    });
  }

  if (students.length > 100) {
    return res.status(400).json({
      ok: false,
      error: 'TOO_MANY_STUDENTS',
      message: '한 번에 최대 100명까지 등록 가능합니다',
    });
  }

  // 학원 정보 조회
  const academyDoc = await collections.academies().doc(academyId).get();
  if (!academyDoc.exists) {
    return res.status(404).json({ ok: false, error: 'ACADEMY_NOT_FOUND' });
  }
  const academyCode = academyDoc.data().code;
  const academyName = academyDoc.data().name;

  const results = {
    success: [],
    failed: [],
  };

  // SMS 모듈 사전 로드
  let sendSMS = null;
  if (!skipSms) {
    try {
      const smsModule = await import('../_core/sms.js');
      sendSMS = smsModule.sendSMS;
    } catch (e) {
      logError('SMS module load error', e);
    }
  }

  for (const student of students) {
    try {
      const { studentName, parentPhone, parentName, classIds, birth, grade, school, memo } = student;

      if (!studentName || !parentPhone) {
        results.failed.push({
          studentName: studentName || '(이름 없음)',
          reason: '이름 또는 전화번호 누락',
        });
        continue;
      }

      const phoneClean = parentPhone.replace(/[^0-9]/g, '');
      if (phoneClean.length < 10) {
        results.failed.push({
          studentName,
          reason: '유효하지 않은 전화번호',
        });
        continue;
      }

      const phone8 = phoneClean.slice(-8);

      // 비밀번호 사전 생성 (트랜잭션 외부 - CPU 작업)
      const studentPassword = generateRandomPassword();
      const { hash: studentHash, salt: studentSalt } = hashPassword(studentPassword);
      const parentPassword = generateRandomPassword();
      const { hash: parentHash, salt: parentSalt } = hashPassword(parentPassword);

      // 트랜잭션으로 학생 등록 (Race Condition 방지)
      const txResult = await db.runTransaction(async (transaction) => {
        // 1. 기존 학생 수 조회
        const existingSnap = await transaction.get(
          collections.enrollments(academyId).where('parentPhone', '==', phoneClean)
        );
        const seq = String(existingSnap.size + 1).padStart(2, '0');
        const localId = `${academyCode}-${phone8}-${seq}`;

        // 2. localId 중복 체크
        const localIdMapping = await transaction.get(
          collections.authMappings().doc(`local_${localId}`)
        );
        if (localIdMapping.exists) {
          throw new Error('LOCALID_CONFLICT');
        }

        // 3. 학부모 문서 확인
        const parentRef = collections.parents().doc(phoneClean);
        const parentDoc = await transaction.get(parentRef);
        const isNewParent = !parentDoc.exists;

        // 4. 문서 참조 생성
        const enrollmentRef = collections.enrollments(academyId).doc();
        const studentUserRef = collections.users().doc();

        // 5. enrollment 생성
        transaction.set(enrollmentRef, {
          studentName,
          parentPhone: phoneClean,
          phone4: phoneClean.slice(-4),
          localId,
          classIds: classIds || [],
          birth: birth || null,
          grade: grade || null,
          school: school || null,
          memo: memo || '',
          status: 'active',
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        // 6. 학부모 문서 생성/업데이트
        if (isNewParent) {
          const parentUserRef = collections.users().doc();

          transaction.set(parentRef, {
            phone1: phoneClean,
            name: parentName || `${studentName} 학부모`,
            academies: [{ academyId, academyName }],
            tempPassword: true,
            createdAt: FieldValue.serverTimestamp(),
          });

          transaction.set(parentUserRef, {
            type: 'parent',
            parentId: phoneClean,
            passwordHash: parentHash,
            passwordSalt: parentSalt,
            status: 'active',
            createdAt: FieldValue.serverTimestamp(),
          });

          transaction.set(collections.authMappings().doc(`phone_${phoneClean}`), {
            userId: parentUserRef.id,
            type: 'parent',
            createdAt: FieldValue.serverTimestamp(),
          });
        } else {
          const parentData = parentDoc.data();
          const academyExists = parentData.academies?.some(a => a.academyId === academyId);
          if (!academyExists) {
            transaction.update(parentRef, {
              academies: FieldValue.arrayUnion({ academyId, academyName }),
            });
          }
        }

        // 7. 학생 계정 생성
        transaction.set(studentUserRef, {
          type: 'student',
          studentId: enrollmentRef.id,
          parentId: phoneClean,
          academyId,
          passwordHash: studentHash,
          passwordSalt: studentSalt,
          status: 'active',
          createdAt: FieldValue.serverTimestamp(),
        });

        // 8. student auth_mapping
        transaction.set(collections.authMappings().doc(`local_${localId}`), {
          userId: studentUserRef.id,
          type: 'student',
          createdAt: FieldValue.serverTimestamp(),
        });

        return {
          enrollmentId: enrollmentRef.id,
          localId,
          parentCreated: isNewParent,
        };
      });

      // SMS 발송 (트랜잭션 외부 - 비동기)
      let smsFailed = false;
      if (sendSMS && !skipSms) {
        try {
          let message = `[${academyName}] ${studentName} 학생 계정\n아이디: ${txResult.localId}\n비밀번호: ${studentPassword}`;
          if (txResult.parentCreated) {
            message += `\n\n학부모 계정\n아이디: ${phoneClean}\n비밀번호: ${parentPassword}`;
          }
          message += '\n첫 로그인 후 비밀번호를 변경해주세요.';
          await sendSMS(phoneClean, message);
        } catch (smsError) {
          logError('Bulk import SMS error', smsError, { studentName });
          smsFailed = true;
        }
      }

      results.success.push({
        studentName,
        localId: txResult.localId,
        enrollmentId: txResult.enrollmentId,
        credentials: {
          studentPassword,
          ...(txResult.parentCreated && { parentPassword }),
        },
        smsFailed,
      });
    } catch (error) {
      if (error.message === 'LOCALID_CONFLICT') {
        results.failed.push({
          studentName: student.studentName || '(오류)',
          reason: '학생 ID 충돌 - 다시 시도해주세요',
        });
      } else {
        logError('Bulk import student error', error, { studentName: student.studentName });
        results.failed.push({
          studentName: student.studentName || '(오류)',
          reason: error.message || '처리 중 오류',
        });
      }
    }
  }

  // SMS 실패 건수 계산
  const smsFailedCount = results.success.filter(s => s.smsFailed).length;
  const warnings = [];
  if (smsFailedCount > 0) {
    warnings.push(`${smsFailedCount}명의 SMS 발송에 실패했습니다. 해당 학생들에게 직접 로그인 정보를 전달해주세요.`);
  }

  return res.status(200).json({
    ok: true,
    message: `${results.success.length}명 등록 완료, ${results.failed.length}명 실패`,
    results,
    ...(warnings.length > 0 && { warnings }),
  });
}

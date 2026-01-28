/**
 * 학부모 프로필 API
 * /api/parent/profile
 *
 * GET: 학부모 프로필 조회
 * PATCH: 학부모 프로필 수정 (이름 등)
 */
import { db, collections, isFirebaseInitialized, FieldValue } from '../_core/firebase.js';
import { verifyToken, UserType } from '../_core/auth.js';
import { logError } from '../_core/logger.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, PATCH, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (!isFirebaseInitialized()) {
    return res.status(500).json({
      ok: false,
      error: 'SERVER_CONFIG_ERROR',
      message: '서버 설정 오류입니다',
    });
  }

  // 인증 확인
  const authResult = await verifyToken(req);
  if (!authResult.ok) {
    return res.status(401).json({
      ok: false,
      error: authResult.error,
      message: '인증이 필요합니다',
    });
  }

  // 학부모 권한 확인
  if (authResult.user.type !== UserType.PARENT) {
    return res.status(403).json({
      ok: false,
      error: 'FORBIDDEN',
      message: '학부모 권한이 필요합니다',
    });
  }

  const parentId = authResult.user.parentId;
  if (!parentId) {
    return res.status(400).json({
      ok: false,
      error: 'NO_PARENT_ID',
      message: '학부모 정보가 없습니다',
    });
  }

  try {
    // GET: 프로필 조회
    if (req.method === 'GET') {
      const parentDoc = await collections.parents().doc(parentId).get();
      if (!parentDoc.exists) {
        return res.status(404).json({
          ok: false,
          error: 'PARENT_NOT_FOUND',
          message: '학부모 정보를 찾을 수 없습니다',
        });
      }

      const parentData = parentDoc.data();

      return res.status(200).json({
        ok: true,
        profile: {
          id: parentId,
          name: parentData.name,
          phone1: parentData.phone1,
          phone2: parentData.phone2 || null,
          email: parentData.email || null,
          createdAt: parentData.createdAt,
        },
      });
    }

    // PATCH: 프로필 수정
    if (req.method === 'PATCH') {
      const { name, email, phone2 } = req.body || {};

      // 최소 하나의 필드가 있어야 함
      if (!name && email === undefined && phone2 === undefined) {
        return res.status(400).json({
          ok: false,
          error: 'NO_FIELDS',
          message: '수정할 필드를 입력해주세요',
        });
      }

      const updates = {
        updatedAt: FieldValue.serverTimestamp(),
      };

      if (name && name.trim()) {
        updates.name = name.trim();
      }
      if (email !== undefined) {
        updates.email = email ? email.trim() : null;
      }
      if (phone2 !== undefined) {
        updates.phone2 = phone2 ? phone2.replace(/[^0-9-]/g, '') : null;
      }

      await collections.parents().doc(parentId).update(updates);

      return res.status(200).json({
        ok: true,
        message: '프로필이 수정되었습니다',
      });
    }

    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  } catch (error) {
    logError('Parent profile error', error);
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}

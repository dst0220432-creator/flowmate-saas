/**
 * 파일 업로드 API
 * /api/upload
 *
 * POST: 파일 업로드 (Base64)
 *
 * 지원 형식: 이미지(jpg, png, gif, webp), PDF
 * 최대 크기: 5MB
 */
import { db, collections, isFirebaseInitialized, FieldValue } from './_core/firebase.js';
import { verifyToken } from './_core/auth.js';
import { getStorage } from 'firebase-admin/storage';
import { logError } from './_core/logger.js';

// 허용되는 파일 타입
const ALLOWED_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '10mb',
    },
  },
};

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

  const authResult = await verifyToken(req);
  if (!authResult.ok) {
    return res.status(401).json({ ok: false, error: authResult.error });
  }

  try {
    const { file, fileName, mimeType, academyId, purpose } = req.body;

    if (!file || !fileName || !mimeType) {
      return res.status(400).json({
        ok: false,
        error: 'MISSING_FIELDS',
        message: '파일, 파일명, 타입이 필요합니다',
      });
    }

    // 파일 타입 검증
    if (!ALLOWED_TYPES[mimeType]) {
      return res.status(400).json({
        ok: false,
        error: 'INVALID_FILE_TYPE',
        message: '이미지(jpg, png, gif, webp) 또는 PDF만 업로드 가능합니다',
      });
    }

    // Base64 데이터 추출 (data:image/png;base64,xxx 형식 처리)
    let base64Data = file;
    if (file.includes(',')) {
      base64Data = file.split(',')[1];
    }

    // 파일 크기 검증 (Base64는 원본보다 약 33% 크므로 보정)
    const fileSize = Buffer.from(base64Data, 'base64').length;
    if (fileSize > MAX_FILE_SIZE) {
      return res.status(400).json({
        ok: false,
        error: 'FILE_TOO_LARGE',
        message: '파일 크기는 5MB 이하여야 합니다',
      });
    }

    // 고유 파일명 생성
    const ext = ALLOWED_TYPES[mimeType];
    const timestamp = Date.now();
    const uniqueFileName = `${timestamp}_${Math.random().toString(36).substring(7)}.${ext}`;

    // Firebase Storage에 업로드 시도
    let fileUrl;
    try {
      const storage = getStorage();
      const bucket = storage.bucket();

      // 경로 설정
      const targetAcademyId = academyId || authResult.user.academyId || 'general';
      const filePath = `uploads/${targetAcademyId}/${purpose || 'homework'}/${uniqueFileName}`;

      const fileBuffer = Buffer.from(base64Data, 'base64');
      const fileRef = bucket.file(filePath);

      await fileRef.save(fileBuffer, {
        metadata: {
          contentType: mimeType,
          metadata: {
            uploadedBy: authResult.user.id,
            originalName: fileName,
          },
        },
      });

      // 공개 URL 생성 (또는 서명된 URL)
      await fileRef.makePublic();
      fileUrl = `https://storage.googleapis.com/${bucket.name}/${filePath}`;
    } catch (storageError) {
      logError('Storage upload error', storageError);
      // Storage 실패 시 Data URL 반환 (임시)
      fileUrl = `data:${mimeType};base64,${base64Data}`;
    }

    // 업로드 기록 저장 (옵션)
    const uploadRecord = {
      fileName,
      originalName: fileName,
      mimeType,
      size: fileSize,
      url: fileUrl,
      uploadedBy: authResult.user.id,
      academyId: academyId || authResult.user.academyId,
      purpose: purpose || 'homework',
      createdAt: FieldValue.serverTimestamp(),
    };

    // uploads 컬렉션에 기록 (추후 정리용)
    const docRef = await db.collection('uploads').add(uploadRecord);

    return res.status(200).json({
      ok: true,
      file: {
        id: docRef.id,
        url: fileUrl,
        fileName,
        mimeType,
        size: fileSize,
      },
    });
  } catch (error) {
    logError('Upload error', error);
    return res.status(500).json({
      ok: false,
      error: 'UPLOAD_FAILED',
      message: '파일 업로드에 실패했습니다',
    });
  }
}

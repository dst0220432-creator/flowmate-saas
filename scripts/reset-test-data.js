/**
 * 테스트 데이터 초기화 스크립트
 * 기존 테스트 데이터 삭제 후 새로 생성
 */
import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });

import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import crypto from 'crypto';

// Firebase 초기화
const serviceAccount = {
  projectId: process.env.FIREBASE_PROJECT_ID || 'flowmate-44103',
  clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
  privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
};

initializeApp({ credential: cert(serviceAccount) });
const db = getFirestore();

// 비밀번호 해시 함수 (auth.js와 동일한 설정 사용)
// NIST SP 800-132 권장 기준: PBKDF2-HMAC-SHA512, 최소 210,000 iterations
const PBKDF2_ITERATIONS = 210000;
const PBKDF2_KEY_LENGTH = 64;
const PBKDF2_ALGORITHM = 'sha512';

function hashPassword(password, salt = null) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, PBKDF2_KEY_LENGTH, PBKDF2_ALGORITHM).toString('hex');
  return { hash, salt };
}

// 컬렉션 모든 문서 삭제
async function deleteCollection(collectionPath) {
  const snapshot = await db.collection(collectionPath).get();
  if (snapshot.empty) return 0;

  const batch = db.batch();
  snapshot.docs.forEach(doc => batch.delete(doc.ref));
  await batch.commit();
  return snapshot.size;
}

// 하위 컬렉션 삭제
async function deleteSubcollections(docPath, subcollections) {
  for (const sub of subcollections) {
    const snapshot = await db.doc(docPath).collection(sub).get();
    if (!snapshot.empty) {
      const batch = db.batch();
      snapshot.docs.forEach(doc => batch.delete(doc.ref));
      await batch.commit();
    }
  }
}

async function resetTestData() {
  console.log('테스트 데이터 초기화 시작...\n');

  try {
    // 1. 기존 데이터 삭제
    console.log('1. 기존 데이터 삭제...');

    // academies의 하위 컬렉션 먼저 삭제
    const academiesSnapshot = await db.collection('academies').get();
    for (const doc of academiesSnapshot.docs) {
      await deleteSubcollections(doc.ref.path, ['staff', 'classes', 'enrollments', 'attendance', 'tuition', 'payments', 'invoices']);
    }

    const deletedCounts = {
      academies: await deleteCollection('academies'),
      users: await deleteCollection('users'),
      parents: await deleteCollection('parents'),
      students: await deleteCollection('students'),
      auth_mappings: await deleteCollection('auth_mappings'),
      superadmins: await deleteCollection('superadmins'),
    };

    console.log('삭제된 문서:', deletedCounts);

    // 2. 테스트 데이터 생성
    console.log('\n2. 새 테스트 데이터 생성...');

    const testData = {
      superadmin: {
        email: 'admin@flowmate.com',
        password: 'admin123!',
        name: '슈퍼관리자',
      },
      academy: {
        code: 'APPLE',
        name: '애플영어학원',
        phone: '010-4201-8426',  // 실제 테스트 번호
        address: '서울시 강남구 테헤란로 123',
        branding: {
          primaryColor: '#4F46E5',
          logo: null,
          banner: null,
          footerText: '애플영어학원 | 영어의 첫걸음',
        },
      },
      academyAdmin: {
        email: 'apple@flowmate.com',
        password: 'apple123!',
        name: '김원장',
        phone: '010-4201-8426',
      },
      teacher: {
        email: 'teacher@flowmate.com',
        password: 'teacher123!',
        name: '이선생',
        phone: '010-4201-8426',
      },
      parent: {
        phone: '010-4201-8426',
        password: 'parent123!',
        name: '홍미영',
      },
      student: {
        name: '홍길동',
        birth: '2015-03-15',
        grade: '초등학교',
        gradeLevel: 3,
        school: '서울초등학교',
      },
      classes: [
        {
          name: '초등 기초반',
          days: ['월', '수', '금'],
          startTime: '15:00',
          endTime: '16:30',
          tuitionFee: 150000,
        },
        {
          name: '초등 심화반',
          days: ['화', '목'],
          startTime: '16:00',
          endTime: '17:30',
          tuitionFee: 180000,
        },
      ],
    };

    const batch = db.batch();

    // 슈퍼관리자
    const superadminRef = db.collection('superadmins').doc(testData.superadmin.email);
    batch.set(superadminRef, {
      email: testData.superadmin.email,
      name: testData.superadmin.name,
      createdAt: FieldValue.serverTimestamp(),
    });

    const superadminUserRef = db.collection('users').doc();
    const superadminPw = hashPassword(testData.superadmin.password);
    batch.set(superadminUserRef, {
      type: 'superadmin',
      email: testData.superadmin.email,
      status: 'active',
      passwordHash: superadminPw.hash,
      passwordSalt: superadminPw.salt,
      createdAt: FieldValue.serverTimestamp(),
    });

    batch.set(db.collection('auth_mappings').doc(`email_${testData.superadmin.email}`), {
      userId: superadminUserRef.id,
      type: 'superadmin',
      createdAt: FieldValue.serverTimestamp(),
    });

    // 학원
    const academyRef = db.collection('academies').doc();
    batch.set(academyRef, {
      code: testData.academy.code,
      name: testData.academy.name,
      phone: testData.academy.phone,
      address: testData.academy.address,
      branding: testData.academy.branding,
      aiCredits: { balance: 1000, monthlyLimit: 5000 },
      counters: { student: 0, invoice: 0 },
      status: 'active',
      createdAt: FieldValue.serverTimestamp(),
    });

    // 학원 관리자
    const academyAdminUserRef = db.collection('users').doc();
    const academyAdminPw = hashPassword(testData.academyAdmin.password);
    batch.set(academyAdminUserRef, {
      type: 'academy_admin',
      email: testData.academyAdmin.email,
      academyId: academyRef.id,
      status: 'active',
      passwordHash: academyAdminPw.hash,
      passwordSalt: academyAdminPw.salt,
      createdAt: FieldValue.serverTimestamp(),
    });

    batch.set(db.collection('auth_mappings').doc(`email_${testData.academyAdmin.email}`), {
      userId: academyAdminUserRef.id,
      type: 'academy_admin',
      createdAt: FieldValue.serverTimestamp(),
    });

    batch.update(academyRef, { adminUserId: academyAdminUserRef.id });

    // 반 (먼저 ref 생성)
    const classRefs = [];
    for (const classData of testData.classes) {
      const classRef = db.collection('academies').doc(academyRef.id).collection('classes').doc();
      classRefs.push(classRef);
    }

    // 강사 (classIds 포함)
    const teacherRef = db.collection('academies').doc(academyRef.id).collection('staff').doc();
    batch.set(teacherRef, {
      name: testData.teacher.name,
      email: testData.teacher.email,
      phone: testData.teacher.phone,
      role: 'teacher',
      status: 'active',
      classIds: classRefs.map(ref => ref.id),  // 담당 반 ID 배열
      createdAt: FieldValue.serverTimestamp(),
    });

    const teacherUserRef = db.collection('users').doc();
    const teacherPw = hashPassword(testData.teacher.password);
    batch.set(teacherUserRef, {
      type: 'teacher',
      email: testData.teacher.email,
      teacherId: teacherRef.id,
      academyId: academyRef.id,
      status: 'active',
      passwordHash: teacherPw.hash,
      passwordSalt: teacherPw.salt,
      createdAt: FieldValue.serverTimestamp(),
    });

    batch.set(db.collection('auth_mappings').doc(`email_${testData.teacher.email}`), {
      userId: teacherUserRef.id,
      type: 'teacher',
      createdAt: FieldValue.serverTimestamp(),
    });

    // 반 데이터 설정
    for (let i = 0; i < testData.classes.length; i++) {
      batch.set(classRefs[i], {
        ...testData.classes[i],
        teacherId: teacherRef.id,
        isActive: true,
        holidays: [],
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    // 학부모
    const parentRef = db.collection('parents').doc();
    batch.set(parentRef, {
      phone1: testData.parent.phone,
      phone2: null,
      name: testData.parent.name,
      email: null,
      createdAt: FieldValue.serverTimestamp(),
    });

    const parentUserRef = db.collection('users').doc();
    const parentPw = hashPassword(testData.parent.password);
    const parentPhoneClean = testData.parent.phone.replace(/[^0-9]/g, '');
    batch.set(parentUserRef, {
      type: 'parent',
      parentId: parentRef.id,
      status: 'active',
      passwordHash: parentPw.hash,
      passwordSalt: parentPw.salt,
      createdAt: FieldValue.serverTimestamp(),
    });

    batch.set(db.collection('auth_mappings').doc(`phone_${parentPhoneClean}`), {
      userId: parentUserRef.id,
      type: 'parent',
      createdAt: FieldValue.serverTimestamp(),
    });

    // 학생
    const studentRef = db.collection('students').doc();
    batch.set(studentRef, {
      name: testData.student.name,
      birth: testData.student.birth,
      gender: null,
      parentId: parentRef.id,
      currentSchool: {
        type: testData.student.grade,
        name: testData.student.school,
        grade: testData.student.gradeLevel,
        needsUpdate: false,
      },
      schoolHistory: [],
      academyHistory: [],
      createdAt: FieldValue.serverTimestamp(),
    });

    // 등록(enrollment)
    const phone8 = parentPhoneClean.slice(-8);
    const localId = `${testData.academy.code}-${phone8}-01`;

    const enrollmentRef = db.collection('academies').doc(academyRef.id).collection('enrollments').doc();
    batch.set(enrollmentRef, {
      studentId: studentRef.id,
      parentId: parentRef.id,
      classId: classRefs[0].id,
      localId: localId,
      studentName: testData.student.name,
      parentPhone: testData.parent.phone,
      className: testData.classes[0].name,
      discounts: [],
      status: 'active',
      enrolledAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
    });

    // 학생 로그인 매핑
    const studentUserRef = db.collection('users').doc();
    const studentPw = hashPassword('student123!');
    batch.set(studentUserRef, {
      type: 'student',
      academyId: academyRef.id,  // 학원 ID 추가
      studentId: enrollmentRef.id,  // enrollment ID 사용 (studentRef.id가 아님)
      parentId: parentRef.id,
      status: 'active',
      passwordHash: studentPw.hash,
      passwordSalt: studentPw.salt,
      createdAt: FieldValue.serverTimestamp(),
    });

    batch.set(db.collection('auth_mappings').doc(`local_${localId}`), {
      userId: studentUserRef.id,
      type: 'student',
      createdAt: FieldValue.serverTimestamp(),
    });

    await batch.commit();

    console.log('\n========================================');
    console.log('테스트 데이터 초기화 완료!');
    console.log('========================================\n');

    console.log('테스트 계정 정보 (모두 전화번호: 010-4201-8426):');
    console.log('----------------------------------------');
    console.log('[슈퍼관리자]');
    console.log(`  이메일: ${testData.superadmin.email}`);
    console.log(`  비밀번호: ${testData.superadmin.password}`);
    console.log('');
    console.log('[학원 관리자]');
    console.log(`  이메일: ${testData.academyAdmin.email}`);
    console.log(`  비밀번호: ${testData.academyAdmin.password}`);
    console.log('');
    console.log('[강사]');
    console.log(`  이메일: ${testData.teacher.email}`);
    console.log(`  비밀번호: ${testData.teacher.password}`);
    console.log('');
    console.log('[학부모]');
    console.log(`  전화번호: ${testData.parent.phone}`);
    console.log(`  비밀번호: ${testData.parent.password}`);
    console.log('');
    console.log('[학생]');
    console.log(`  아이디: ${localId}`);
    console.log(`  비밀번호: student123!`);
    console.log('----------------------------------------');
    console.log('\n모든 인증은 010-4201-8426 번호로 가능합니다.');

  } catch (error) {
    console.error('초기화 오류:', error);
    process.exit(1);
  }
}

resetTestData();

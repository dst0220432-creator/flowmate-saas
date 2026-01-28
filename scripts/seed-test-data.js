/**
 * 테스트 데이터 시드 스크립트
 * 실제 학원 운영 시나리오를 반영한 데이터 생성
 *
 * 실행: node scripts/seed-test-data.js
 */
import dotenv from 'dotenv';
dotenv.config({ path: '.env.development' });
dotenv.config({ path: '.env.local' });

import crypto from 'crypto';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

// Firebase 초기화
const serviceAccount = {
  projectId: process.env.FIREBASE_PROJECT_ID || 'flowmate-44103',
  clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
  privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
};

if (!getApps().length) {
  initializeApp({ credential: cert(serviceAccount) });
}

const db = getFirestore();

// 비밀번호 해싱
function hashPassword(password, salt = null) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 10000, 64, 'sha512').toString('hex');
  return { hash, salt };
}

// ===========================================
// 테스트 데이터 정의
// ===========================================

const ACADEMY = {
  code: 'SMART',
  name: '스마트영어학원',
  phone: '02-1234-5678',
  email: 'info@smart-academy.com',
  address: '서울시 강남구 테헤란로 123',
  branding: {
    primaryColor: '#4F46E5',
    logo: null,
    footerText: '스마트영어학원 | 영어의 시작'
  },
  settings: {
    lateThreshold: 10,
    absentThreshold: 30,
    notifications: {
      attendance: true,
      late: true,
      absent: true,
      payment: true
    }
  },
  aiCredits: {
    balance: 100,
    monthlyLimit: 500
  }
};

const STAFF = [
  {
    email: 'admin@smart.com',
    password: '1234',
    name: '김관리',
    phone: '010-1111-1111',
    role: 'academy_admin'
  },
  {
    email: 'teacher1@smart.com',
    password: '1234',
    name: '이선생',
    phone: '010-2222-2222',
    role: 'teacher'
  },
  {
    email: 'teacher2@smart.com',
    password: '1234',
    name: '박선생',
    phone: '010-3333-3333',
    role: 'teacher'
  }
];

const CLASSES = [
  {
    name: '초등 기초반',
    days: ['월', '수', '금'],
    startTime: '15:00',
    endTime: '16:30',
    tuitionFee: 150000,
    teacherIndex: 1 // 이선생
  },
  {
    name: '초등 심화반',
    days: ['화', '목'],
    startTime: '15:00',
    endTime: '16:30',
    tuitionFee: 180000,
    teacherIndex: 1 // 이선생
  },
  {
    name: '중등 기초반',
    days: ['월', '수', '금'],
    startTime: '17:00',
    endTime: '19:00',
    tuitionFee: 200000,
    teacherIndex: 2 // 박선생
  },
  {
    name: '고등 수능반',
    days: ['화', '목', '토'],
    startTime: '19:00',
    endTime: '21:30',
    tuitionFee: 250000,
    teacherIndex: 2 // 박선생
  }
];

// 학부모와 학생 (학부모 1명당 1~2명 자녀)
const FAMILIES = [
  {
    parent: { name: '홍길동', phone: '010-1234-5678' },
    children: [
      { name: '홍민준', grade: '초3', school: '서울초등학교', classIndex: 0 }
    ]
  },
  {
    parent: { name: '김철수', phone: '010-2345-6789' },
    children: [
      { name: '김서연', grade: '초5', school: '강남초등학교', classIndex: 1 },
      { name: '김지우', grade: '초2', school: '강남초등학교', classIndex: 0 }
    ]
  },
  {
    parent: { name: '이영희', phone: '010-3456-7890' },
    children: [
      { name: '이하은', grade: '중2', school: '역삼중학교', classIndex: 2 }
    ]
  },
  {
    parent: { name: '박지민', phone: '010-4567-8901' },
    children: [
      { name: '박준서', grade: '고1', school: '서울고등학교', classIndex: 3 },
      { name: '박서준', grade: '중3', school: '역삼중학교', classIndex: 2 }
    ]
  },
  {
    parent: { name: '최수진', phone: '010-5678-9012' },
    children: [
      { name: '최예린', grade: '초4', school: '대치초등학교', classIndex: 0 }
    ]
  },
  {
    parent: { name: '정민호', phone: '010-6789-0123' },
    children: [
      { name: '정유나', grade: '고2', school: '서울고등학교', classIndex: 3 }
    ]
  }
];

const SUPERADMIN = {
  email: 'super@flowmate.com',
  password: '1234',
  name: '슈퍼관리자'
};

// ===========================================
// 데이터 삭제 및 생성
// ===========================================

async function deleteCollection(collectionRef) {
  const snap = await collectionRef.limit(500).get();
  if (snap.empty) return 0;

  const batch = db.batch();
  snap.docs.forEach(doc => batch.delete(doc.ref));
  await batch.commit();

  return snap.size + await deleteCollection(collectionRef);
}

async function clearAllData() {
  console.log('기존 데이터 삭제 중...');

  // academies 하위 컬렉션 삭제
  const academiesSnap = await db.collection('academies').get();
  for (const academyDoc of academiesSnap.docs) {
    const subCollections = ['staff', 'classes', 'enrollments', 'payments', 'invoices'];
    for (const subColl of subCollections) {
      const count = await deleteCollection(academyDoc.ref.collection(subColl));
      if (count > 0) console.log(`  - academies/${academyDoc.id}/${subColl}: ${count}개 삭제`);
    }
    // attendance 하위 컬렉션
    const attendanceSnap = await academyDoc.ref.collection('attendance').get();
    for (const monthDoc of attendanceSnap.docs) {
      await deleteCollection(monthDoc.ref.collection('sheets'));
      await deleteCollection(monthDoc.ref.collection('records'));
      await monthDoc.ref.delete();
    }
    // tuition 하위 컬렉션
    const tuitionSnap = await academyDoc.ref.collection('tuition').get();
    for (const tuitionDoc of tuitionSnap.docs) {
      if (tuitionDoc.id === 'assignments') {
        const monthsSnap = await tuitionDoc.ref.listCollections();
        for (const monthColl of monthsSnap) {
          await deleteCollection(monthColl);
        }
      }
      await tuitionDoc.ref.delete();
    }
  }

  const collections = ['academies', 'users', 'parents', 'auth_mappings', 'superadmins', 'students'];
  for (const collName of collections) {
    const count = await deleteCollection(db.collection(collName));
    if (count > 0) console.log(`  - ${collName}: ${count}개 삭제`);
  }
}

async function seedData() {
  console.log('\n테스트 데이터 생성 중...\n');

  const batch = db.batch();
  const refs = {
    academy: null,
    staff: [],
    classes: [],
    enrollments: [],
    parents: []
  };

  // 1. 슈퍼관리자 생성
  console.log('1. 슈퍼관리자 생성');
  const superPw = hashPassword(SUPERADMIN.password);
  const superRef = db.collection('superadmins').doc(SUPERADMIN.email);
  batch.set(superRef, {
    email: SUPERADMIN.email,
    name: SUPERADMIN.name,
    passwordHash: superPw.hash,
    passwordSalt: superPw.salt,
    createdAt: FieldValue.serverTimestamp()
  });

  const superUserRef = db.collection('users').doc();
  batch.set(superUserRef, {
    type: 'superadmin',
    email: SUPERADMIN.email,
    passwordHash: superPw.hash,
    passwordSalt: superPw.salt,
    status: 'active',
    createdAt: FieldValue.serverTimestamp()
  });

  batch.set(db.collection('auth_mappings').doc(`email_${SUPERADMIN.email}`), {
    userId: superUserRef.id,
    type: 'superadmin',
    createdAt: FieldValue.serverTimestamp()
  });

  // 2. 학원 생성
  console.log('2. 학원 생성:', ACADEMY.name);
  const academyRef = db.collection('academies').doc();
  refs.academy = academyRef;
  batch.set(academyRef, {
    ...ACADEMY,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  });

  // 3. 스태프(관리자/강사) 생성
  console.log('3. 스태프 생성');
  for (const staff of STAFF) {
    const pw = hashPassword(staff.password);
    const staffRef = academyRef.collection('staff').doc();
    refs.staff.push({ ref: staffRef, data: staff });

    batch.set(staffRef, {
      email: staff.email,
      name: staff.name,
      phone: staff.phone,
      role: staff.role,
      status: 'active',
      classIds: [],
      createdAt: FieldValue.serverTimestamp()
    });

    const userRef = db.collection('users').doc();
    batch.set(userRef, {
      type: staff.role,
      email: staff.email,
      academyId: academyRef.id,
      ...(staff.role === 'teacher' ? { teacherId: staffRef.id } : {}),
      passwordHash: pw.hash,
      passwordSalt: pw.salt,
      status: 'active',
      createdAt: FieldValue.serverTimestamp()
    });

    batch.set(db.collection('auth_mappings').doc(`email_${staff.email}`), {
      userId: userRef.id,
      type: staff.role,
      createdAt: FieldValue.serverTimestamp()
    });

    console.log(`   - ${staff.name} (${staff.role}): ${staff.email}`);
  }

  // 4. 반 생성
  console.log('4. 반 생성');
  for (const cls of CLASSES) {
    const classRef = academyRef.collection('classes').doc();
    const teacherStaff = refs.staff[cls.teacherIndex];

    refs.classes.push({ ref: classRef, data: cls });

    batch.set(classRef, {
      name: cls.name,
      days: cls.days,
      startTime: cls.startTime,
      endTime: cls.endTime,
      tuitionFee: cls.tuitionFee,
      teacherId: teacherStaff.ref.id,
      teacherName: teacherStaff.data.name,
      studentCount: 0,
      isActive: true,
      holidays: [],
      createdAt: FieldValue.serverTimestamp()
    });

    console.log(`   - ${cls.name} (${cls.days.join('/')} ${cls.startTime}~${cls.endTime})`);
  }

  await batch.commit();
  console.log('   >> 1차 배치 완료\n');

  // 5. 학생 및 학부모 생성 (별도 배치)
  console.log('5. 학생 및 학부모 생성');
  const batch2 = db.batch();

  for (const family of FAMILIES) {
    const phoneClean = family.parent.phone.replace(/-/g, '');
    const phone8 = phoneClean.slice(-8);

    // 학부모 문서
    const parentRef = db.collection('parents').doc(phoneClean);
    batch2.set(parentRef, {
      phone1: family.parent.phone,
      name: family.parent.name,
      academies: [{ academyId: refs.academy.id, academyName: ACADEMY.name }],
      createdAt: FieldValue.serverTimestamp()
    });

    // 학부모 계정
    const parentPw = hashPassword('1234');
    const parentUserRef = db.collection('users').doc();
    batch2.set(parentUserRef, {
      type: 'parent',
      parentId: parentRef.id,
      passwordHash: parentPw.hash,
      passwordSalt: parentPw.salt,
      status: 'active',
      createdAt: FieldValue.serverTimestamp()
    });

    batch2.set(db.collection('auth_mappings').doc(`phone_${phoneClean}`), {
      userId: parentUserRef.id,
      type: 'parent',
      createdAt: FieldValue.serverTimestamp()
    });

    console.log(`   학부모: ${family.parent.name} (${family.parent.phone})`);

    // 자녀(학생) 생성
    for (let i = 0; i < family.children.length; i++) {
      const child = family.children[i];
      const seq = String(i + 1).padStart(2, '0');
      const localId = `${ACADEMY.code}-${phone8}-${seq}`;
      const classRef = refs.classes[child.classIndex].ref;

      const enrollRef = refs.academy.collection('enrollments').doc();
      batch2.set(enrollRef, {
        studentName: child.name,
        parentPhone: family.parent.phone,
        phone4: phoneClean.slice(-4),
        localId,
        classIds: [classRef.id],
        grade: child.grade,
        school: child.school,
        birth: null,
        memo: '',
        status: 'active',
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });

      // 학생 계정
      const studentPw = hashPassword('1234');
      const studentUserRef = db.collection('users').doc();
      batch2.set(studentUserRef, {
        type: 'student',
        studentId: enrollRef.id,
        parentId: parentRef.id,
        academyId: refs.academy.id,
        passwordHash: studentPw.hash,
        passwordSalt: studentPw.salt,
        status: 'active',
        createdAt: FieldValue.serverTimestamp()
      });

      batch2.set(db.collection('auth_mappings').doc(`local_${localId}`), {
        userId: studentUserRef.id,
        type: 'student',
        createdAt: FieldValue.serverTimestamp()
      });

      console.log(`      -> ${child.name} (${child.grade}, ${CLASSES[child.classIndex].name}) ID: ${localId}`);
    }
  }

  await batch2.commit();
  console.log('   >> 2차 배치 완료\n');

  // 6. 반별 학생 수 업데이트
  console.log('6. 반별 학생 수 업데이트');
  for (const cls of refs.classes) {
    const enrollSnap = await refs.academy.collection('enrollments')
      .where('classIds', 'array-contains', cls.ref.id)
      .where('status', '==', 'active')
      .get();

    await cls.ref.update({ studentCount: enrollSnap.size });
    console.log(`   - ${cls.data.name}: ${enrollSnap.size}명`);
  }

  return refs;
}

// ===========================================
// 실행
// ===========================================

async function main() {
  console.log('========================================');
  console.log('Flow Mate 테스트 데이터 시드');
  console.log('========================================\n');

  try {
    await clearAllData();
    const refs = await seedData();

    console.log('\n========================================');
    console.log('테스트 계정 정보');
    console.log('========================================\n');

    console.log('[슈퍼관리자]');
    console.log(`  아이디: ${SUPERADMIN.email}`);
    console.log(`  비밀번호: ${SUPERADMIN.password}`);

    console.log('\n[학원 관리자]');
    console.log(`  아이디: ${STAFF[0].email}`);
    console.log(`  비밀번호: ${STAFF[0].password}`);

    console.log('\n[강사]');
    STAFF.slice(1).forEach(s => {
      console.log(`  ${s.name}: ${s.email} / ${s.password}`);
    });

    console.log('\n[학부모] - 전화번호로 로그인');
    FAMILIES.forEach(f => {
      console.log(`  ${f.parent.name}: ${f.parent.phone} / 1234`);
    });

    console.log('\n[학생] - 학원ID로 로그인');
    FAMILIES.forEach(f => {
      const phoneClean = f.parent.phone.replace(/-/g, '');
      const phone8 = phoneClean.slice(-8);
      f.children.forEach((c, i) => {
        const seq = String(i + 1).padStart(2, '0');
        const localId = `${ACADEMY.code}-${phone8}-${seq}`;
        console.log(`  ${c.name}: ${localId} / 1234`);
      });
    });

    console.log('\n========================================');
    console.log('완료! 서버를 시작하여 테스트하세요.');
    console.log('  npm run dev');
    console.log('========================================\n');

  } catch (error) {
    console.error('시드 오류:', error);
    process.exit(1);
  }

  process.exit(0);
}

main();

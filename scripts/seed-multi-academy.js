/**
 * 멀티 학원 테스트 데이터 시드 스크립트
 *
 * 다양한 테스트 케이스:
 * - 3개 학원 (스마트, 영재, 빛나리)
 * - 여러 학원에서 근무하는 강사
 * - 여러 학원에 자녀를 둔 학부모
 * - 같은 학원에 여러 자녀를 둔 학부모
 * - 여러 반에 등록된 학생
 *
 * 실행: node scripts/seed-multi-academy.js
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

const SUPERADMIN = {
  email: 'super@flowmate.com',
  password: 'super1234',
  name: '플랫폼관리자'
};

// 3개 학원 정의
const ACADEMIES = [
  {
    code: 'SMART',
    name: '스마트영어학원',
    phone: '02-1234-5678',
    email: 'info@smart-academy.com',
    address: '서울시 강남구 테헤란로 123',
    branding: { primaryColor: '#4F46E5', logo: null },
    aiCredits: { balance: 100, monthlyLimit: 500 }
  },
  {
    code: 'GENIUS',
    name: '영재영어학원',
    phone: '02-2345-6789',
    email: 'info@genius-english.com',
    address: '서울시 서초구 서초대로 456',
    branding: { primaryColor: '#10B981', logo: null },
    aiCredits: { balance: 150, monthlyLimit: 500 }
  },
  {
    code: 'BRIGHT',
    name: '빛나리영어학원',
    phone: '031-3456-7890',
    email: 'info@bright-english.com',
    address: '경기도 성남시 분당구 판교로 789',
    branding: { primaryColor: '#F59E0B', logo: null },
    aiCredits: { balance: 200, monthlyLimit: 500 }
  }
];

// 스태프 정의 (일부는 여러 학원에 근무)
const STAFF_BY_ACADEMY = {
  SMART: [
    { email: 'admin@smart.com', password: '1234', name: '김관리', phone: '010-1111-1111', role: 'academy_admin' },
    { email: 'lee@smart.com', password: '1234', name: '이선생', phone: '010-2222-2222', role: 'teacher' },
    { email: 'park@smart.com', password: '1234', name: '박선생', phone: '010-3333-3333', role: 'teacher' },
    // 김영어: 스마트 + 영재 학원 모두 근무
    { email: 'kim.english@gmail.com', password: '1234', name: '김영어', phone: '010-4444-4444', role: 'teacher', multiAcademy: ['SMART', 'GENIUS'] }
  ],
  GENIUS: [
    { email: 'admin@genius.com', password: '1234', name: '최원장', phone: '010-5555-5555', role: 'academy_admin' },
    { email: 'choi@genius.com', password: '1234', name: '최선생', phone: '010-6666-6666', role: 'teacher' },
    // 김영어는 SMART에서 정의됨
  ],
  BRIGHT: [
    { email: 'admin@bright.com', password: '1234', name: '정원장', phone: '010-7777-7777', role: 'academy_admin' },
    { email: 'jung@bright.com', password: '1234', name: '정선생', phone: '010-8888-8888', role: 'teacher' },
    // 박멀티: 빛나리 + 영재 학원 모두 근무
    { email: 'park.multi@gmail.com', password: '1234', name: '박멀티', phone: '010-9999-9999', role: 'teacher', multiAcademy: ['BRIGHT', 'GENIUS'] }
  ]
};

// 반 정의 (학원별)
const CLASSES_BY_ACADEMY = {
  SMART: [
    { name: '초등 기초반', days: ['월', '수', '금'], startTime: '15:00', endTime: '16:30', tuitionFee: 150000, teacherEmail: 'lee@smart.com' },
    { name: '초등 심화반', days: ['화', '목'], startTime: '15:00', endTime: '16:30', tuitionFee: 180000, teacherEmail: 'lee@smart.com' },
    { name: '중등 기초반', days: ['월', '수', '금'], startTime: '17:00', endTime: '19:00', tuitionFee: 200000, teacherEmail: 'park@smart.com' },
    { name: '고등 수능반', days: ['화', '목', '토'], startTime: '19:00', endTime: '21:30', tuitionFee: 250000, teacherEmail: 'kim.english@gmail.com' }
  ],
  GENIUS: [
    { name: 'Junior A', days: ['월', '수'], startTime: '14:00', endTime: '15:30', tuitionFee: 160000, teacherEmail: 'choi@genius.com' },
    { name: 'Junior B', days: ['화', '목'], startTime: '14:00', endTime: '15:30', tuitionFee: 160000, teacherEmail: 'choi@genius.com' },
    { name: 'Senior Class', days: ['월', '수', '금'], startTime: '16:00', endTime: '18:00', tuitionFee: 220000, teacherEmail: 'kim.english@gmail.com' },
    { name: 'TOEFL Prep', days: ['토'], startTime: '10:00', endTime: '13:00', tuitionFee: 300000, teacherEmail: 'park.multi@gmail.com' }
  ],
  BRIGHT: [
    { name: '왕초보반', days: ['월', '수', '금'], startTime: '15:00', endTime: '16:00', tuitionFee: 120000, teacherEmail: 'jung@bright.com' },
    { name: '초등 정규반', days: ['화', '목'], startTime: '16:00', endTime: '17:30', tuitionFee: 150000, teacherEmail: 'jung@bright.com' },
    { name: '중등 정규반', days: ['월', '수', '금'], startTime: '18:00', endTime: '20:00', tuitionFee: 200000, teacherEmail: 'park.multi@gmail.com' }
  ]
};

// 가족 정의 (다양한 케이스)
const FAMILIES = [
  // 케이스 1: 한 학원에 자녀 1명
  {
    parent: { name: '홍길동', phone: '010-1234-5678' },
    children: [
      { name: '홍민준', grade: '초3', school: '서울초등학교', academy: 'SMART', className: '초등 기초반' }
    ]
  },
  // 케이스 2: 한 학원에 자녀 2명
  {
    parent: { name: '김철수', phone: '010-2345-6789' },
    children: [
      { name: '김서연', grade: '초5', school: '강남초등학교', academy: 'SMART', className: '초등 심화반' },
      { name: '김지우', grade: '초2', school: '강남초등학교', academy: 'SMART', className: '초등 기초반' }
    ]
  },
  // 케이스 3: 서로 다른 학원에 자녀 2명 (핵심 케이스!)
  {
    parent: { name: '박지민', phone: '010-3456-7890' },
    children: [
      { name: '박준서', grade: '고1', school: '서울고등학교', academy: 'SMART', className: '고등 수능반' },
      { name: '박서준', grade: '중2', school: '분당중학교', academy: 'BRIGHT', className: '중등 정규반' }
    ]
  },
  // 케이스 4: 3개 학원에 자녀 3명 (극단 케이스)
  {
    parent: { name: '이영희', phone: '010-4567-8901' },
    children: [
      { name: '이하은', grade: '초4', school: '대치초등학교', academy: 'SMART', className: '초등 심화반' },
      { name: '이하늘', grade: '중1', school: '대치중학교', academy: 'GENIUS', className: 'Senior Class' },
      { name: '이하람', grade: '초2', school: '판교초등학교', academy: 'BRIGHT', className: '왕초보반' }
    ]
  },
  // 케이스 5: 영재학원만 이용
  {
    parent: { name: '최수진', phone: '010-5678-9012' },
    children: [
      { name: '최예린', grade: '초5', school: '서초초등학교', academy: 'GENIUS', className: 'Junior A' },
      { name: '최예빈', grade: '초3', school: '서초초등학교', academy: 'GENIUS', className: 'Junior B' }
    ]
  },
  // 케이스 6: 빛나리학원만 이용
  {
    parent: { name: '정민호', phone: '010-6789-0123' },
    children: [
      { name: '정유나', grade: '중3', school: '분당중학교', academy: 'BRIGHT', className: '중등 정규반' }
    ]
  },
  // 케이스 7: 한 학생이 여러 반에 등록 (TOEFL + 정규반)
  {
    parent: { name: '강민수', phone: '010-7890-1234' },
    children: [
      { name: '강태영', grade: '고2', school: '분당고등학교', academy: 'GENIUS', classNames: ['Senior Class', 'TOEFL Prep'] }
    ]
  },
  // 케이스 8: 같은 학원에 3명
  {
    parent: { name: '윤서연', phone: '010-8901-2345' },
    children: [
      { name: '윤지호', grade: '초6', school: '역삼초등학교', academy: 'SMART', className: '초등 심화반' },
      { name: '윤지민', grade: '초3', school: '역삼초등학교', academy: 'SMART', className: '초등 기초반' },
      { name: '윤지우', grade: '중1', school: '역삼중학교', academy: 'SMART', className: '중등 기초반' }
    ]
  }
];

// ===========================================
// 데이터 삭제 함수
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
  console.log('기존 데이터 삭제 중...\n');

  // academies 하위 컬렉션 삭제
  const academiesSnap = await db.collection('academies').get();
  for (const academyDoc of academiesSnap.docs) {
    const subCollections = ['staff', 'classes', 'enrollments', 'payments', 'invoices', 'notices', 'homework'];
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
    const tuitionCollections = ['catalog', 'discounts', 'assignments'];
    for (const tuitionColl of tuitionCollections) {
      const count = await deleteCollection(academyDoc.ref.collection('tuition').doc('data').collection(tuitionColl));
      if (count > 0) console.log(`  - academies/${academyDoc.id}/tuition/${tuitionColl}: ${count}개 삭제`);
    }
  }

  const collections = ['academies', 'users', 'parents', 'auth_mappings', 'superadmins', 'students'];
  for (const collName of collections) {
    const count = await deleteCollection(db.collection(collName));
    if (count > 0) console.log(`  - ${collName}: ${count}개 삭제`);
  }

  console.log('');
}

// ===========================================
// 데이터 생성 함수
// ===========================================

async function seedData() {
  console.log('테스트 데이터 생성 중...\n');

  const refs = {
    academies: {},      // { SMART: docRef, GENIUS: docRef, BRIGHT: docRef }
    staffByEmail: {},   // { email: { academyCode: staffRef } }
    classesByName: {},  // { academyCode: { className: classRef } }
    parentsByPhone: {}  // { phone: parentRef }
  };

  // =====================
  // 1. 슈퍼관리자 생성
  // =====================
  console.log('1. 슈퍼관리자 생성');
  const superPw = hashPassword(SUPERADMIN.password);
  await db.collection('superadmins').doc(SUPERADMIN.email).set({
    email: SUPERADMIN.email,
    name: SUPERADMIN.name,
    passwordHash: superPw.hash,
    passwordSalt: superPw.salt,
    createdAt: FieldValue.serverTimestamp()
  });

  const superUserRef = db.collection('users').doc();
  await superUserRef.set({
    type: 'superadmin',
    email: SUPERADMIN.email,
    passwordHash: superPw.hash,
    passwordSalt: superPw.salt,
    status: 'active',
    createdAt: FieldValue.serverTimestamp()
  });

  await db.collection('auth_mappings').doc(`email_${SUPERADMIN.email}`).set({
    userId: superUserRef.id,
    type: 'superadmin',
    createdAt: FieldValue.serverTimestamp()
  });
  console.log(`   - ${SUPERADMIN.name}: ${SUPERADMIN.email}\n`);

  // =====================
  // 2. 학원 생성
  // =====================
  console.log('2. 학원 생성');
  for (const academy of ACADEMIES) {
    const academyRef = db.collection('academies').doc();
    refs.academies[academy.code] = academyRef;
    refs.classesByName[academy.code] = {};

    await academyRef.set({
      ...academy,
      settings: {
        lateThreshold: 10,
        absentThreshold: 30,
        notifications: { attendance: true, late: true, absent: true, payment: true }
      },
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    console.log(`   - [${academy.code}] ${academy.name}`);
  }
  console.log('');

  // =====================
  // 3. 스태프 생성 (관리자/강사)
  // =====================
  console.log('3. 스태프 생성');
  const processedEmails = new Set();

  for (const [academyCode, staffList] of Object.entries(STAFF_BY_ACADEMY)) {
    const academyRef = refs.academies[academyCode];
    console.log(`   [${academyCode}]`);

    for (const staff of staffList) {
      // 멀티 학원 강사인 경우
      if (staff.multiAcademy) {
        if (processedEmails.has(staff.email)) continue;
        processedEmails.add(staff.email);

        // 각 학원에 스태프 문서 생성
        const pw = hashPassword(staff.password);
        const academyIds = [];
        const staffRefs = [];

        for (const code of staff.multiAcademy) {
          const acRef = refs.academies[code];
          const staffRef = acRef.collection('staff').doc();

          await staffRef.set({
            email: staff.email,
            name: staff.name,
            phone: staff.phone,
            role: staff.role,
            status: 'active',
            classIds: [],
            createdAt: FieldValue.serverTimestamp()
          });

          if (!refs.staffByEmail[staff.email]) refs.staffByEmail[staff.email] = {};
          refs.staffByEmail[staff.email][code] = staffRef;
          academyIds.push(acRef.id);
          staffRefs.push({ academyId: acRef.id, staffId: staffRef.id });
        }

        // 유저 문서 (멀티 학원)
        const userRef = db.collection('users').doc();
        await userRef.set({
          type: staff.role,
          email: staff.email,
          academyIds: academyIds,  // 여러 학원 ID
          staffRefs: staffRefs,    // 각 학원별 staffId
          passwordHash: pw.hash,
          passwordSalt: pw.salt,
          status: 'active',
          createdAt: FieldValue.serverTimestamp()
        });

        await db.collection('auth_mappings').doc(`email_${staff.email}`).set({
          userId: userRef.id,
          type: staff.role,
          createdAt: FieldValue.serverTimestamp()
        });

        console.log(`      - ${staff.name} (${staff.role}) - 다중학원: ${staff.multiAcademy.join(', ')}`);
      } else {
        // 단일 학원 스태프
        const pw = hashPassword(staff.password);
        const staffRef = academyRef.collection('staff').doc();

        await staffRef.set({
          email: staff.email,
          name: staff.name,
          phone: staff.phone,
          role: staff.role,
          status: 'active',
          classIds: [],
          createdAt: FieldValue.serverTimestamp()
        });

        if (!refs.staffByEmail[staff.email]) refs.staffByEmail[staff.email] = {};
        refs.staffByEmail[staff.email][academyCode] = staffRef;

        const userRef = db.collection('users').doc();
        await userRef.set({
          type: staff.role,
          email: staff.email,
          academyId: academyRef.id,
          ...(staff.role === 'teacher' ? { teacherId: staffRef.id } : {}),
          passwordHash: pw.hash,
          passwordSalt: pw.salt,
          status: 'active',
          createdAt: FieldValue.serverTimestamp()
        });

        await db.collection('auth_mappings').doc(`email_${staff.email}`).set({
          userId: userRef.id,
          type: staff.role,
          createdAt: FieldValue.serverTimestamp()
        });

        console.log(`      - ${staff.name} (${staff.role}): ${staff.email}`);
      }
    }
  }
  console.log('');

  // =====================
  // 4. 반 생성
  // =====================
  console.log('4. 반 생성');
  for (const [academyCode, classList] of Object.entries(CLASSES_BY_ACADEMY)) {
    const academyRef = refs.academies[academyCode];
    console.log(`   [${academyCode}]`);

    for (const cls of classList) {
      const classRef = academyRef.collection('classes').doc();
      refs.classesByName[academyCode][cls.name] = classRef;

      // 담당 선생님 찾기
      const teacherStaffRef = refs.staffByEmail[cls.teacherEmail]?.[academyCode];

      await classRef.set({
        name: cls.name,
        days: cls.days,
        startTime: cls.startTime,
        endTime: cls.endTime,
        tuitionFee: cls.tuitionFee,
        teacherId: teacherStaffRef?.id || null,
        studentCount: 0,
        isActive: true,
        holidays: [],
        createdAt: FieldValue.serverTimestamp()
      });

      console.log(`      - ${cls.name} (${cls.days.join('/')}) ${cls.startTime}~${cls.endTime}`);
    }
  }
  console.log('');

  // =====================
  // 5. 학부모 및 학생 생성
  // =====================
  console.log('5. 학부모 및 학생 생성');

  for (const family of FAMILIES) {
    const phoneClean = family.parent.phone.replace(/-/g, '');

    // 자녀들이 등록된 학원 목록 수집
    const academySet = new Set();
    for (const child of family.children) {
      academySet.add(child.academy);
    }
    const academyInfos = Array.from(academySet).map(code => ({
      academyId: refs.academies[code].id,
      academyName: ACADEMIES.find(a => a.code === code).name
    }));

    // 학부모 문서
    const parentRef = db.collection('parents').doc(phoneClean);
    await parentRef.set({
      phone1: family.parent.phone,
      name: family.parent.name,
      academies: academyInfos,
      createdAt: FieldValue.serverTimestamp()
    });
    refs.parentsByPhone[phoneClean] = parentRef;

    // 학부모 계정
    const parentPw = hashPassword('1234');
    const parentUserRef = db.collection('users').doc();
    await parentUserRef.set({
      type: 'parent',
      parentId: parentRef.id,
      academyIds: academyInfos.map(a => a.academyId),
      passwordHash: parentPw.hash,
      passwordSalt: parentPw.salt,
      status: 'active',
      createdAt: FieldValue.serverTimestamp()
    });

    await db.collection('auth_mappings').doc(`phone_${phoneClean}`).set({
      userId: parentUserRef.id,
      type: 'parent',
      createdAt: FieldValue.serverTimestamp()
    });

    const academyNames = academyInfos.map(a => a.academyName).join(', ');
    console.log(`   학부모: ${family.parent.name} (${family.parent.phone}) - 학원: ${academyNames}`);

    // 자녀(학생) 생성
    for (let i = 0; i < family.children.length; i++) {
      const child = family.children[i];
      const academyCode = child.academy;
      const academyRef = refs.academies[academyCode];
      const academyData = ACADEMIES.find(a => a.code === academyCode);

      const phone8 = phoneClean.slice(-8);
      const seq = String(i + 1).padStart(2, '0');
      const localId = `${academyCode}-${phone8}-${seq}`;

      // 반 ID 목록 (여러 반에 등록 가능)
      let classIds = [];
      if (child.classNames) {
        classIds = child.classNames.map(name => refs.classesByName[academyCode][name]?.id).filter(Boolean);
      } else if (child.className) {
        const classId = refs.classesByName[academyCode][child.className]?.id;
        if (classId) classIds = [classId];
      }

      const enrollRef = academyRef.collection('enrollments').doc();
      await enrollRef.set({
        studentName: child.name,
        parentPhone: family.parent.phone,
        phone4: phoneClean.slice(-4),
        localId,
        classIds,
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
      await studentUserRef.set({
        type: 'student',
        studentId: enrollRef.id,
        parentId: parentRef.id,
        academyId: academyRef.id,
        passwordHash: studentPw.hash,
        passwordSalt: studentPw.salt,
        status: 'active',
        createdAt: FieldValue.serverTimestamp()
      });

      await db.collection('auth_mappings').doc(`local_${localId}`).set({
        userId: studentUserRef.id,
        type: 'student',
        createdAt: FieldValue.serverTimestamp()
      });

      const classNames = child.classNames ? child.classNames.join(', ') : child.className;
      console.log(`      -> ${child.name} (${child.grade}) [${academyData.name}] ${classNames} - ID: ${localId}`);
    }
  }
  console.log('');

  // =====================
  // 6. 반별 학생 수 업데이트
  // =====================
  console.log('6. 반별 학생 수 업데이트');
  for (const [academyCode, classMap] of Object.entries(refs.classesByName)) {
    const academyRef = refs.academies[academyCode];

    for (const [className, classRef] of Object.entries(classMap)) {
      const enrollSnap = await academyRef.collection('enrollments')
        .where('classIds', 'array-contains', classRef.id)
        .where('status', '==', 'active')
        .get();

      await classRef.update({ studentCount: enrollSnap.size });
      if (enrollSnap.size > 0) {
        console.log(`   [${academyCode}] ${className}: ${enrollSnap.size}명`);
      }
    }
  }

  return refs;
}

// ===========================================
// 실행
// ===========================================

async function main() {
  console.log('========================================');
  console.log('Flow Mate 멀티 학원 테스트 데이터');
  console.log('========================================\n');

  try {
    await clearAllData();
    await seedData();

    console.log('\n========================================');
    console.log('테스트 계정 정보');
    console.log('========================================\n');

    console.log('[슈퍼관리자]');
    console.log(`  아이디: ${SUPERADMIN.email}`);
    console.log(`  비밀번호: ${SUPERADMIN.password}`);

    console.log('\n[학원별 관리자]');
    for (const [code, staffList] of Object.entries(STAFF_BY_ACADEMY)) {
      const admin = staffList.find(s => s.role === 'academy_admin');
      if (admin) {
        console.log(`  [${code}] ${admin.email} / ${admin.password}`);
      }
    }

    console.log('\n[다중 학원 강사]');
    console.log('  김영어: kim.english@gmail.com / 1234 (SMART + GENIUS)');
    console.log('  박멀티: park.multi@gmail.com / 1234 (BRIGHT + GENIUS)');

    console.log('\n[다중 학원 학부모]');
    console.log('  박지민: 010-3456-7890 / 1234 (SMART + BRIGHT)');
    console.log('  이영희: 010-4567-8901 / 1234 (SMART + GENIUS + BRIGHT)');

    console.log('\n[학부모 전체] - 전화번호 / 1234');
    FAMILIES.forEach(f => {
      const academies = [...new Set(f.children.map(c => c.academy))].join('+');
      console.log(`  ${f.parent.name}: ${f.parent.phone} (${academies})`);
    });

    console.log('\n[학생 ID 예시]');
    console.log('  홍민준 (SMART): SMART-12345678-01 / 1234');
    console.log('  박준서 (SMART): SMART-34567890-01 / 1234');
    console.log('  박서준 (BRIGHT): BRIGHT-34567890-02 / 1234');

    console.log('\n========================================');
    console.log('테스트 케이스 요약');
    console.log('========================================\n');
    console.log('1. 3개 학원: SMART, GENIUS, BRIGHT');
    console.log('2. 다중 학원 강사: 김영어 (2곳), 박멀티 (2곳)');
    console.log('3. 다중 학원 학부모: 박지민 (2곳), 이영희 (3곳)');
    console.log('4. 한 학원에 3명 자녀: 윤서연 가족');
    console.log('5. 여러 반 수강: 강태영 (Senior Class + TOEFL Prep)');
    console.log('');
    console.log('서버 시작: npm run dev');
    console.log('========================================\n');

  } catch (error) {
    console.error('시드 오류:', error);
    process.exit(1);
  }

  process.exit(0);
}

main();

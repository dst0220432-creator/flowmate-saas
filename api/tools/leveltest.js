/**
 * 레벨테스트 API
 * /api/tools/leveltest
 *
 * POST actions:
 * - generate: 레벨테스트 문제 생성
 * - grade: 답안 채점
 * - save_result: 결과 저장
 * - get_results: 결과 조회
 */
import { db, collections, isFirebaseInitialized, FieldValue } from '../_core/firebase.js';
import { verifyToken, UserType } from '../_core/auth.js';
import { geminiText } from '../_core/gemini.js';
import { verifyToolAuth, deductCredits, TOOL_CREDITS } from '../_core/toolAuth.js';
import { logError, logWarn } from '../_core/logger.js';

// 레벨별 문제 설정
const LEVEL_CONFIG = {
  elementary: {
    name: '초등',
    grammar: ['be동사', '일반동사 현재', '명사 복수형', '인칭대명사'],
    vocabulary: 300,
    readingLength: 50,
    questionCount: 20,
  },
  middle1: {
    name: '중1',
    grammar: ['현재진행형', '과거시제', '조동사 can/will', '비교급'],
    vocabulary: 800,
    readingLength: 100,
    questionCount: 25,
  },
  middle2: {
    name: '중2',
    grammar: ['현재완료', '수동태', '관계대명사 who/which', '접속사'],
    vocabulary: 1200,
    readingLength: 150,
    questionCount: 25,
  },
  middle3: {
    name: '중3',
    grammar: ['관계대명사 that/what', '현재완료진행', '가정법 기초', '분사'],
    vocabulary: 1800,
    readingLength: 180,
    questionCount: 30,
  },
  high1: {
    name: '고1',
    grammar: ['가정법', '분사구문', '관계부사', '도치'],
    vocabulary: 2500,
    readingLength: 200,
    questionCount: 30,
  },
  high2: {
    name: '고2',
    grammar: ['복합관계사', '강조구문', '동격', '생략'],
    vocabulary: 3500,
    readingLength: 250,
    questionCount: 35,
  },
  high3: {
    name: '고3/수능',
    grammar: ['전치사구', '명사구/형용사구', '절의 종류', '수능빈출 구문'],
    vocabulary: 4500,
    readingLength: 300,
    questionCount: 40,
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

  try {
    const { action } = req.body || {};

    switch (action) {
      case 'generate':
        return handleGenerate(req, res, authResult.user);
      case 'grade':
        return handleGrade(req, res, authResult.user);
      case 'save_result':
        return handleSaveResult(req, res, authResult.user);
      case 'get_results':
        return handleGetResults(req, res, authResult.user);
      default:
        return res.status(400).json({
          ok: false,
          error: 'INVALID_ACTION',
          message: '올바른 액션을 지정해주세요',
        });
    }
  } catch (error) {
    logError('Level test error', error);
    return res.status(500).json({
      ok: false,
      error: 'SERVER_ERROR',
      message: '서버 오류가 발생했습니다',
    });
  }
}

/**
 * 레벨테스트 문제 생성
 */
async function handleGenerate(req, res, user) {
  const { targetLevel, studentName, academyId: requestAcademyId } = req.body;

  if (!targetLevel) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_LEVEL',
      message: '목표 레벨을 선택해주세요',
    });
  }

  const levelConfig = LEVEL_CONFIG[targetLevel];
  if (!levelConfig) {
    return res.status(400).json({
      ok: false,
      error: 'INVALID_LEVEL',
      message: '올바른 레벨을 선택해주세요',
      validLevels: Object.keys(LEVEL_CONFIG),
    });
  }

  const academyId = requestAcademyId || user.academyId;
  if (!academyId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_ACADEMY_ID',
      message: '학원 ID가 필요합니다',
    });
  }

  // 크레딧 확인 및 차감
  const creditResult = await verifyToolAuth(academyId, 'leveltest');
  if (!creditResult.ok) {
    return res.status(403).json(creditResult);
  }

  // AI로 문제 생성
  const prompt = buildGeneratePrompt(targetLevel, levelConfig);

  try {
    const result = await geminiText(prompt, { temp: 0.4, max: 4096 });

    // JSON 파싱
    let testData;
    try {
      const jsonMatch = result.match(/```json\n?([\s\S]*?)\n?```/) || [null, result];
      testData = JSON.parse(jsonMatch[1] || result);
    } catch (e) {
      logWarn('JSON parse error', { error: e.message });
      return res.status(500).json({
        ok: false,
        error: 'AI_PARSE_ERROR',
        message: 'AI 응답 파싱에 실패했습니다',
      });
    }

    // 크레딧 차감
    await deductCredits(academyId, TOOL_CREDITS.leveltest, 'leveltest', user.id);

    // 테스트 문서 생성 (임시 저장)
    const testRef = db.collection('academies').doc(academyId).collection('leveltests').doc();
    await testRef.set({
      targetLevel,
      levelName: levelConfig.name,
      studentName: studentName || null,
      questions: testData.questions,
      answerKey: testData.answerKey,
      status: 'generated', // generated, in_progress, completed
      createdBy: user.id,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    return res.status(200).json({
      ok: true,
      testId: testRef.id,
      targetLevel,
      levelName: levelConfig.name,
      questions: testData.questions, // 정답 제외한 문제만
      questionCount: testData.questions.length,
      creditsUsed: TOOL_CREDITS.leveltest,
      remainingCredits: creditResult.remainingCredits - TOOL_CREDITS.leveltest,
    });
  } catch (error) {
    logError('AI generation error', error);
    return res.status(500).json({
      ok: false,
      error: 'AI_ERROR',
      message: 'AI 문제 생성에 실패했습니다',
    });
  }
}

/**
 * 답안 채점
 */
async function handleGrade(req, res, user) {
  const { testId, answers, academyId: requestAcademyId } = req.body;

  if (!testId || !answers) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_FIELDS',
      message: '테스트 ID와 답안이 필요합니다',
    });
  }

  const academyId = requestAcademyId || user.academyId;
  if (!academyId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_ACADEMY_ID',
      message: '학원 ID가 필요합니다',
    });
  }

  // 테스트 조회
  const testRef = db.collection('academies').doc(academyId).collection('leveltests').doc(testId);
  const testDoc = await testRef.get();

  if (!testDoc.exists) {
    return res.status(404).json({
      ok: false,
      error: 'TEST_NOT_FOUND',
      message: '테스트를 찾을 수 없습니다',
    });
  }

  const testData = testDoc.data();

  // 채점
  const results = [];
  let correctCount = 0;
  const categoryScores = {};

  testData.answerKey.forEach((answer, index) => {
    const studentAnswer = answers[index] || answers[String(index)] || '';
    const isCorrect = studentAnswer.toString().toLowerCase().trim() ===
                      answer.answer.toString().toLowerCase().trim();

    if (isCorrect) correctCount++;

    // 카테고리별 점수 계산
    const category = answer.category || 'general';
    if (!categoryScores[category]) {
      categoryScores[category] = { correct: 0, total: 0 };
    }
    categoryScores[category].total++;
    if (isCorrect) categoryScores[category].correct++;

    results.push({
      questionNumber: index + 1,
      studentAnswer,
      correctAnswer: answer.answer,
      isCorrect,
      category,
      explanation: answer.explanation || null,
    });
  });

  const totalQuestions = testData.answerKey.length;
  const score = Math.round((correctCount / totalQuestions) * 100);

  // 레벨 판정
  const recommendedLevel = determineLevel(score, testData.targetLevel, categoryScores);

  // 결과 저장
  await testRef.update({
    status: 'completed',
    studentAnswers: answers,
    results,
    score,
    correctCount,
    totalQuestions,
    categoryScores,
    recommendedLevel,
    gradedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  return res.status(200).json({
    ok: true,
    testId,
    score,
    correctCount,
    totalQuestions,
    results,
    categoryScores,
    recommendedLevel,
    targetLevel: testData.targetLevel,
    levelName: testData.levelName,
  });
}

/**
 * 결과 저장 (학생 정보 연결)
 */
async function handleSaveResult(req, res, user) {
  const { testId, studentId, studentName, academyId: requestAcademyId } = req.body;

  if (!testId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_TEST_ID',
      message: '테스트 ID가 필요합니다',
    });
  }

  const academyId = requestAcademyId || user.academyId;

  const testRef = db.collection('academies').doc(academyId).collection('leveltests').doc(testId);
  const testDoc = await testRef.get();

  if (!testDoc.exists) {
    return res.status(404).json({
      ok: false,
      error: 'TEST_NOT_FOUND',
      message: '테스트를 찾을 수 없습니다',
    });
  }

  // 학생 정보 업데이트
  const updates = {
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (studentId) updates.studentId = studentId;
  if (studentName) updates.studentName = studentName;

  await testRef.update(updates);

  // 학생 문서에도 레벨테스트 결과 저장
  if (studentId) {
    const testData = testDoc.data();
    const enrollmentRef = collections.enrollments(academyId).doc(studentId);
    await enrollmentRef.update({
      lastLevelTest: {
        testId,
        score: testData.score,
        recommendedLevel: testData.recommendedLevel,
        testedAt: FieldValue.serverTimestamp(),
      },
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  return res.status(200).json({
    ok: true,
    message: '결과가 저장되었습니다',
  });
}

/**
 * 결과 조회
 */
async function handleGetResults(req, res, user) {
  const { testId, studentId, academyId: requestAcademyId, limit = 20 } = req.body;

  const academyId = requestAcademyId || user.academyId;
  if (!academyId) {
    return res.status(400).json({
      ok: false,
      error: 'MISSING_ACADEMY_ID',
      message: '학원 ID가 필요합니다',
    });
  }

  const testsRef = db.collection('academies').doc(academyId).collection('leveltests');

  // 특정 테스트 조회
  if (testId) {
    const testDoc = await testsRef.doc(testId).get();
    if (!testDoc.exists) {
      return res.status(404).json({
        ok: false,
        error: 'TEST_NOT_FOUND',
        message: '테스트를 찾을 수 없습니다',
      });
    }

    const data = testDoc.data();
    return res.status(200).json({
      ok: true,
      test: {
        id: testDoc.id,
        ...data,
        createdAt: data.createdAt?.toDate?.() || data.createdAt,
        gradedAt: data.gradedAt?.toDate?.() || data.gradedAt,
      },
    });
  }

  // 목록 조회
  let query = testsRef.where('status', '==', 'completed').orderBy('createdAt', 'desc');

  if (studentId) {
    query = query.where('studentId', '==', studentId);
  }

  const snapshot = await query.limit(parseInt(limit)).get();
  const tests = [];

  snapshot.forEach(doc => {
    const data = doc.data();
    tests.push({
      id: doc.id,
      studentName: data.studentName,
      studentId: data.studentId,
      targetLevel: data.targetLevel,
      levelName: data.levelName,
      score: data.score,
      recommendedLevel: data.recommendedLevel,
      createdAt: data.createdAt?.toDate?.() || data.createdAt,
    });
  });

  return res.status(200).json({
    ok: true,
    tests,
    total: tests.length,
  });
}

/**
 * 문제 생성 프롬프트
 */
function buildGeneratePrompt(targetLevel, config) {
  return `You are an English level test generator for Korean students at ${config.name} level.

Generate a comprehensive level test with ${config.questionCount} questions covering:

1. **Grammar (40%)**: ${config.grammar.join(', ')}
2. **Vocabulary (30%)**: Target vocabulary size: ${config.vocabulary} words
3. **Reading Comprehension (30%)**: Passage length: ~${config.readingLength} words

Question Types:
- Multiple choice (4 options, A/B/C/D)
- Fill in the blank
- Sentence ordering
- Error correction

Format your response as JSON:
\`\`\`json
{
  "questions": [
    {
      "number": 1,
      "type": "multiple_choice",
      "category": "grammar",
      "question": "Choose the correct answer...",
      "options": ["A) option1", "B) option2", "C) option3", "D) option4"],
      "passage": null
    },
    {
      "number": 2,
      "type": "fill_blank",
      "category": "vocabulary",
      "question": "Fill in the blank: The weather is very _____ today.",
      "options": null,
      "passage": null
    }
  ],
  "answerKey": [
    {
      "number": 1,
      "answer": "B",
      "category": "grammar",
      "explanation": "Because..."
    }
  ]
}
\`\`\`

Requirements:
- Questions should be appropriate for ${config.name} level Korean students
- Include clear Korean translations where helpful
- Ensure balanced difficulty within the level
- Make reading passages interesting and educational
- Return valid JSON only`;
}

/**
 * 점수 기반 레벨 판정
 */
function determineLevel(score, targetLevel, categoryScores) {
  const levels = Object.keys(LEVEL_CONFIG);
  const currentIndex = levels.indexOf(targetLevel);

  // 문법/어휘 약점 분석
  const grammarScore = categoryScores.grammar ?
    (categoryScores.grammar.correct / categoryScores.grammar.total) * 100 : 0;
  const vocabScore = categoryScores.vocabulary ?
    (categoryScores.vocabulary.correct / categoryScores.vocabulary.total) * 100 : 0;

  let recommendedIndex = currentIndex;

  if (score >= 90) {
    // 상위 레벨 추천
    recommendedIndex = Math.min(currentIndex + 1, levels.length - 1);
  } else if (score >= 70) {
    // 현재 레벨 적합
    recommendedIndex = currentIndex;
  } else if (score >= 50) {
    // 하위 레벨 추천
    recommendedIndex = Math.max(currentIndex - 1, 0);
  } else {
    // 2단계 하위 추천
    recommendedIndex = Math.max(currentIndex - 2, 0);
  }

  return {
    level: levels[recommendedIndex],
    levelName: LEVEL_CONFIG[levels[recommendedIndex]].name,
    score,
    analysis: {
      grammar: Math.round(grammarScore),
      vocabulary: Math.round(vocabScore),
      reading: categoryScores.reading ?
        Math.round((categoryScores.reading.correct / categoryScores.reading.total) * 100) : null,
    },
    recommendation: score >= 70 ?
      `${LEVEL_CONFIG[levels[recommendedIndex]].name} 레벨이 적합합니다.` :
      `${LEVEL_CONFIG[levels[recommendedIndex]].name} 레벨부터 시작하는 것을 권장합니다.`,
  };
}

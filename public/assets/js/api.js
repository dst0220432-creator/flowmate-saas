/**
 * API 클라이언트
 * Flow Mate - 영어학원 SaaS 플랫폼
 */

const API_BASE = '/api';

/**
 * API 요청 헬퍼
 */
async function apiRequest(endpoint, options = {}) {
  const { method = 'GET', body, requireAuth = true } = options;

  const headers = {
    'Content-Type': 'application/json',
  };

  // 인증 토큰 추가
  if (requireAuth) {
    const token = await window.FlowMate.auth.getIdToken();
    if (!token) {
      throw new Error('인증이 필요합니다');
    }
    headers['Authorization'] = `Bearer ${token}`;
  }

  const fetchOptions = {
    method,
    headers,
  };

  if (body && method !== 'GET') {
    fetchOptions.body = JSON.stringify(body);
  }

  const response = await fetch(`${API_BASE}${endpoint}`, fetchOptions);
  const data = await response.json();

  if (!response.ok) {
    const error = new Error(data.message || '요청 실패');
    error.code = data.error;
    error.status = response.status;
    throw error;
  }

  return data;
}

/**
 * API 메서드
 */
const api = {
  // ============================================
  // Auth
  // ============================================
  auth: {
    // 로그인
    async login(loginId, password, academyCode = null) {
      return apiRequest('/auth/login', {
        method: 'POST',
        body: { loginId, password, academyCode },
        requireAuth: false,
      });
    },

    // 학부모 회원가입
    async register(data) {
      return apiRequest('/auth/register', {
        method: 'POST',
        body: data,
        requireAuth: false,
      });
    },

    // SMS 인증번호 발송
    async sendVerifyCode(phone, purpose = 'register') {
      return apiRequest('/auth/verify/send', {
        method: 'POST',
        body: { phone, purpose },
        requireAuth: false,
      });
    },

    // SMS 인증번호 확인
    async verifyCode(phone, code, purpose = 'register') {
      return apiRequest('/auth/verify/check', {
        method: 'POST',
        body: { phone, code, purpose },
        requireAuth: false,
      });
    },

    // 현재 사용자 정보
    async me() {
      return apiRequest('/auth/me');
    },

    // 비밀번호 변경
    async changePassword(currentPassword, newPassword) {
      return apiRequest('/auth/password', {
        method: 'PUT',
        body: { currentPassword, newPassword },
      });
    },
  },

  // ============================================
  // SuperAdmin
  // ============================================
  superadmin: {
    // 학원 목록
    async getAcademies(params = {}) {
      const query = new URLSearchParams(params).toString();
      return apiRequest(`/superadmin/academies?${query}`);
    },

    // 학원 생성
    async createAcademy(data) {
      return apiRequest('/superadmin/academies', {
        method: 'POST',
        body: data,
      });
    },

    // 학원 수정
    async updateAcademy(academyId, data) {
      return apiRequest(`/superadmin/academies/${academyId}`, {
        method: 'PUT',
        body: data,
      });
    },

    // 플랫폼 통계
    async getStats() {
      return apiRequest('/superadmin/stats');
    },
  },

  // ============================================
  // Academy
  // ============================================
  academy: {
    // 학원 공개 정보 (인증 불필요)
    async getPublicInfo(academyCode) {
      return apiRequest(`/academy/public/${academyCode}`, {
        requireAuth: false,
      });
    },

    // AI 크레딧 조회
    async getCredits() {
      return apiRequest('/academy/credits');
    },

    // 학원 코드 변경
    async changeCode(data) {
      return apiRequest('/academy/change-code', {
        method: 'POST',
        body: data,
      });
    },

    // === 반 === (academyId는 토큰에서 자동 추출)
    async getClasses() {
      return apiRequest('/academy/classes');
    },

    async createClass(data) {
      return apiRequest('/academy/classes', {
        method: 'POST',
        body: data,
      });
    },

    async updateClass(classId, data) {
      return apiRequest('/academy/classes', {
        method: 'PATCH',
        body: { id: classId, ...data },
      });
    },

    async deleteClass(classId) {
      return apiRequest(`/academy/classes?id=${classId}`, {
        method: 'DELETE',
      });
    },

    // === 학생 ===
    async getStudents(params = {}) {
      const query = new URLSearchParams(params).toString();
      return apiRequest(`/academy/students?${query}`);
    },

    async createStudent(data) {
      return apiRequest('/academy/students', {
        method: 'POST',
        body: data,
      });
    },

    async updateStudent(studentId, data) {
      return apiRequest('/academy/students', {
        method: 'PATCH',
        body: { id: studentId, ...data },
      });
    },

    // === 출결 ===
    async tagAttendance(phone4) {
      return apiRequest('/academy/attendance/tag', {
        method: 'POST',
        body: { phone4 },
      });
    },

    async getAttendanceSheet(classId, month) {
      return apiRequest(`/academy/attendance/sheet?classId=${classId}&month=${month}`);
    },

    async updateAttendance(data) {
      return apiRequest('/academy/attendance/sheet', {
        method: 'PATCH',
        body: data,
      });
    },
  },

  // ============================================
  // Parent
  // ============================================
  parent: {
    // 가입 학원 목록
    async getAcademies() {
      return apiRequest('/parent/academies');
    },

    // 내 자녀 목록
    async getStudents(academyId) {
      return apiRequest(`/parent/students?academyId=${academyId}`);
    },

    // 출결 확인
    async getAttendance(academyId, studentId, month) {
      return apiRequest(`/parent/attendance?academyId=${academyId}&studentId=${studentId}&month=${month}`);
    },

    // 결제 목록
    async getPayments(academyId) {
      return apiRequest(`/parent/payments?academyId=${academyId}`);
    },

    // 결제 진행
    async pay(invoiceId) {
      return apiRequest(`/parent/pay/${invoiceId}`, {
        method: 'POST',
      });
    },
  },
};

// 전역 노출
window.FlowMate = window.FlowMate || {};
window.FlowMate.api = api;

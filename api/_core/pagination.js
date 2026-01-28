/**
 * 페이지네이션 유틸리티
 */

/**
 * 기본 페이지네이션 설정
 */
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

/**
 * 페이지네이션 파라미터 파싱
 * @param {object} query - req.query 객체
 * @returns {{ page: number, limit: number, offset: number }}
 */
export function parsePaginationParams(query) {
  const page = Math.max(1, parseInt(query.page) || 1);
  const limit = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, parseInt(query.limit) || DEFAULT_PAGE_SIZE)
  );
  const offset = (page - 1) * limit;

  return { page, limit, offset };
}

/**
 * 커서 기반 페이지네이션 파라미터 파싱
 * @param {object} query - req.query 객체
 * @returns {{ limit: number, cursor: string|null, direction: 'next'|'prev' }}
 */
export function parseCursorParams(query) {
  const limit = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, parseInt(query.limit) || DEFAULT_PAGE_SIZE)
  );
  const cursor = query.cursor || null;
  const direction = query.direction === 'prev' ? 'prev' : 'next';

  return { limit, cursor, direction };
}

/**
 * 페이지네이션 응답 생성
 * @param {Array} items - 데이터 배열
 * @param {number} total - 전체 개수
 * @param {object} params - 페이지네이션 파라미터
 * @returns {object} 페이지네이션된 응답
 */
export function createPaginatedResponse(items, total, params) {
  const { page, limit } = params;
  const totalPages = Math.ceil(total / limit);

  return {
    data: items,
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1,
    },
  };
}

/**
 * 커서 기반 페이지네이션 응답 생성
 * @param {Array} items - 데이터 배열
 * @param {number} limit - 요청된 limit
 * @param {Function} getCursor - 아이템에서 커서 추출 함수
 * @returns {object} 커서 페이지네이션된 응답
 */
export function createCursorResponse(items, limit, getCursor) {
  const hasMore = items.length > limit;
  const data = hasMore ? items.slice(0, limit) : items;

  return {
    data,
    pagination: {
      hasMore,
      nextCursor: hasMore && data.length > 0 ? getCursor(data[data.length - 1]) : null,
      prevCursor: data.length > 0 ? getCursor(data[0]) : null,
    },
  };
}

/**
 * Firestore 쿼리에 페이지네이션 적용
 * @param {Query} query - Firestore 쿼리
 * @param {object} params - 페이지네이션 파라미터
 * @returns {Query} 페이지네이션 적용된 쿼리
 */
export function applyPaginationToQuery(query, params) {
  const { limit, offset } = params;
  return query.offset(offset).limit(limit);
}

/**
 * Firestore 쿼리에 커서 기반 페이지네이션 적용
 * @param {Query} query - Firestore 쿼리
 * @param {object} params - 커서 파라미터
 * @param {DocumentSnapshot} cursorDoc - 커서 문서
 * @returns {Query} 페이지네이션 적용된 쿼리
 */
export function applyCursorToQuery(query, params, cursorDoc) {
  const { limit, direction } = params;

  if (cursorDoc) {
    if (direction === 'next') {
      query = query.startAfter(cursorDoc);
    } else {
      query = query.endBefore(cursorDoc);
    }
  }

  // 실제 hasMore 확인을 위해 limit + 1 조회
  return query.limit(limit + 1);
}

export default {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  parsePaginationParams,
  parseCursorParams,
  createPaginatedResponse,
  createCursorResponse,
  applyPaginationToQuery,
  applyCursorToQuery,
};

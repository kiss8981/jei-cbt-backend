export const ErrorCodes = {
  VALIDATION_FAILED: {
    code: 4000,
    message: '필수 입력값이 올바르지 않습니다.',
  },
  AUTH_NOT_FOUND: {
    code: 4001,
    message: '로그인이 필요합니다.',
  },
  USER_PASSWORD_MISMATCH: {
    code: 4002,
    message: '비밀번호 또는 전화번호가 올바르지 않습니다.',
  },
  USER_TOKEN_EXPIRED: {
    code: 4003,
    message: '토큰이 만료되었습니다.',
  },
  USER_PHONE_DUPLICATE: {
    code: 4004,
    message: '이미 가입된 전화번호입니다.',
  },
  USER_NOT_REGISTERED: {
    code: 4005,
    message: '가입되지 않은 사용자입니다.',
  },
  PASSWORD_RESET_TOO_MANY_REQUESTS: {
    code: 4006,
    message: '인증번호 요청이 너무 많습니다. 잠시 후 다시 시도해주세요.',
  },
  PASSWORD_RESET_CODE_INVALID: {
    code: 4007,
    message: '인증번호가 올바르지 않습니다.',
  },
  PASSWORD_RESET_CODE_EXPIRED: {
    code: 4008,
    message: '인증번호가 만료되었습니다. 다시 요청해주세요.',
  },
  PASSWORD_RESET_TOKEN_INVALID: {
    code: 4009,
    message: '비밀번호 변경 요청이 만료되었거나 유효하지 않습니다.',
  },
  PASSWORD_RESET_PASSWORD_MISMATCH: {
    code: 4010,
    message: '비밀번호 확인이 일치하지 않습니다.',
  },
  QUESTION_NOT_FOUND: {
    code: 4100,
    message: '존재하지 않는 문제입니다.',
  },
  WRONG_QUESTION_NOT_FOUND: {
    code: 4101,
    message: '존재하지 않는 오답노트 문제입니다.',
  },
  UNIT_NOT_FOUND: {
    code: 4200,
    message: '존재하지 않는 능력 단위 입니다.',
  },
  UNIT_NAME_DUPLICATED: {
    code: 4201,
    message: '이미 존재하는 능력 단위명입니다.',
  },
  UNIT_HAS_QUESTIONS: {
    code: 4202,
    message: '문제가 등록된 능력 단위는 삭제할 수 없습니다.',
  },
  QUESTION_SESSION_NOT_FOUND: {
    code: 4300,
    message: '존재하지 않는 세션입니다.',
  },
  QUESTION_SESSION_SEGMENT_NOT_FOUND: {
    code: 4301,
    message: '존재하지 않는 세션 구간입니다.',
  },
  QUESTION_NEXT_NOT_FOUND: {
    code: 4302,
    message: '다음 문제가 존재하지 않습니다.',
  },
  QUESTION_SESSION_CONFLICT: { code: 4303, message: '응시 상태가 바뀌었습니다. 현재 상태를 다시 확인해 주세요.' },
  NOTICE_NOT_FOUND: {
    code: 4400,
    message: '존재하지 않는 게시글입니다.',
  },

  IMPORT_JOB_NOT_FOUND: {
    code: 4600,
    message: '가져오기 작업을 찾을 수 없습니다.',
  },
  IMPORT_FILE_INVALID: {
    code: 4601,
    message: 'PDF 또는 HWPX 파일만 올릴 수 있습니다.',
  },
  IMPORT_FILE_TOO_LARGE: { code: 4602, message: '파일이 너무 큽니다.' },
  IMPORT_HWP_NOT_SUPPORTED: {
    code: 4603,
    message:
      '구버전 HWP는 지원하지 않습니다. HWPX 또는 PDF로 저장해 올려 주세요.',
  },
  IMPORT_ENCRYPTED: {
    code: 4604,
    message: '암호가 걸렸거나 배포용으로 잠긴 문서는 분석할 수 없습니다.',
  },
  IMPORT_INVALID_STATE: {
    code: 4605,
    message: '현재 상태에서는 할 수 없는 작업입니다.',
  },
  IMPORT_ITEM_NOT_FOUND: { code: 4606, message: '문항을 찾을 수 없습니다.' },
  IMPORT_ITEM_CONFLICT: {
    code: 4607,
    message: '다른 사용자가 먼저 수정했습니다. 새로고침해 주세요.',
  },
  IMPORT_ITEM_NOT_APPROVABLE: {
    code: 4608,
    message: '해결되지 않은 오류가 있어 승인할 수 없습니다.',
  },
  IMPORT_COMMIT_BLOCKED: {
    code: 4609,
    message: '등록 전에 확인이 필요한 항목이 있습니다.',
  },
  IMPORT_TOO_MANY_JOBS: {
    code: 4610,
    message: '진행 중인 가져오기가 너무 많습니다.',
  },
  IMPORT_COMMIT_KEY_CONFLICT: {
    code: 4611,
    message:
      '같은 요청 키로 다른 목록이 전송됐습니다. 화면을 새로고침해 주세요.',
  },
  IMPORT_DUPLICATE_BLOCKED: {
    code: 4612,
    message: '같은 능력단위에 동일한 문제가 이미 있습니다.',
  },
  IMPORT_GROUP_CONFLICT: {
    code: 4613,
    message: '세트가 다른 곳에서 먼저 수정됐습니다. 새로고침해 주세요.',
  },
  IMPORT_AI_UNAVAILABLE: {
    code: 5600,
    message: 'AI 분석 도구를 실행할 수 없습니다. 관리자에게 문의하세요.',
  },
  IMPORT_AI_AUTH_REQUIRED: {
    code: 5601,
    message:
      'AI 로그인이 만료됐습니다. 서버에서 Codex 로그인을 다시 해 주세요.',
  },
  IMPORT_AI_QUOTA: {
    code: 5602,
    message:
      'AI 사용량 한도에 도달했습니다. 잠시 후 자동으로 이어서 진행합니다.',
  },

  S3_FILE_GET_ERROR: {
    code: 5100,
    message: '파일을 가져오는 데 실패했습니다.',
  },
  S3_FILE_COPY_ERROR: {
    code: 5101,
    message: '파일을 복사하는 데 실패했습니다.',
  },
  S3_FILE_DELETE_ERROR: {
    code: 5102,
    message: '파일을 삭제하는 데 실패했습니다.',
  },
  S3_PRESIGNED_URL_ERROR: {
    code: 5103,
    message: '파일 업로드 URL 생성에 실패했습니다.',
  },
  S3_UNSUPPORTED_FILE_TYPE: {
    code: 5104,
    message: '지원하지 않는 파일 형식입니다.',
  },
};

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

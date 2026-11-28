// 같은 상위 도메인(.jeischool.kr) 아래에 환경을 여러 개 띄우면 로그인 쿠키 이름이 겹친다.
// 환경마다 COOKIE_PREFIX를 다르게 주면 서로 섞이지 않는다. 비워 두면 기존 이름 그대로다.
export const cookieName = (name: string) =>
  `${process.env.COOKIE_PREFIX ?? ''}${name}`;

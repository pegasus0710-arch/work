// ─────────────────────────────────────────────────────────────
// 업무 앱 공용 Firebase 설정 (이 저장소의 모든 업무 앱이 같이 씀)
// 1) Firebase 콘솔 > 프로젝트 설정 > 내 앱(웹) 의 설정값을 아래에 붙여넣기
// 2) Authentication > 사용자 에 계정 2개를 만들고 이메일을 아래에 적기
//    - 팀 공용 계정: 이 계정의 비밀번호가 곧 "팀 비번"
//    - 관리자 계정: 제이 본인 이메일 (비번 분실 시 이메일로 재설정)
// apiKey 가 비어 있으면 서버 없이 "데모 모드"(이 브라우저에만 저장)로 동작합니다.
// ─────────────────────────────────────────────────────────────
export const firebaseConfig = {
  apiKey: "",
  authDomain: "",
  projectId: "",
  storageBucket: "",
  messagingSenderId: "",
  appId: "",
};

export const TEAM_EMAIL = "team@example.com";
export const ADMIN_EMAIL = "admin@example.com";

export const DEMO_MODE = !firebaseConfig.apiKey;

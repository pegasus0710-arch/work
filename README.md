# 업무 모음 (work)

여러 업무 웹앱을 폴더별로 모아두는 저장소입니다. GitHub Pages로 올리면 아래 주소로 열립니다.

| 주소 | 내용 |
|---|---|
| `https://<깃허브아이디>.github.io/work/` | 업무 모음 첫 화면 (앱 목록) |
| `https://<깃허브아이디>.github.io/work/weekly-schedule/` | 대외영업 주간 활동 일정 |

## 폴더 구조

```
work/
├─ index.html                 업무 모음 첫 화면 (앱 카드 목록)
├─ shared/                    모든 업무 앱이 같이 쓰는 것
│  ├─ firebase-config.js      Firebase 설정값 · 팀/관리자 이메일  ← 여기만 채우면 됨
│  ├─ store.js                저장소 공용 코드 (Firebase / 데모 모드)
│  └─ holidays/kr.json        대한민국 공휴일 (매월 자동 갱신)
├─ weekly-schedule/           ① 대외영업 주간 활동 일정
│  ├─ index.html · style.css · manifest.webmanifest (폰 설치) · sw.js (최신 파일 받기·설치용)
│  └─ js/ app.js (메인) · admin.js (관리자) · month.js (월간) · calendar.js (날짜 선택)
│         · install.js (앱 설치 버튼) · date.js (주차 계산)
├─ scripts/fetch-holidays.mjs 공휴일 받아오는 스크립트
├─ .github/workflows/holidays.yml  매월 1일 공휴일 자동 갱신
└─ firestore.rules            Firebase 보안 규칙 (콘솔에 붙여넣기)
```

**새 업무 앱 추가**: `work/새폴더/` 를 만들고 → `index.html` 에 카드 한 줄 추가 → 앱 코드에서 `createStore("새앱이름")` 으로 쓰면 데이터가 `apps/새앱이름/` 아래로 따로 저장됩니다 → `firestore.rules` 에 그 앱 규칙 추가.

---

## 처음 설정 (한 번만)

### 0. 먼저 데모로 보기
`shared/firebase-config.js` 의 `apiKey` 가 비어 있으면 **데모 모드**로 돌아갑니다 (이 브라우저에만 저장).
팀 비번 `demo` · 관리자 비번 `admin` · 사원 PIN 처음엔 `0000`.

### 1. GitHub 저장소
1. GitHub에서 새 저장소 `work` 만들기 (무료 계정은 **Public** 이어야 Pages 사용 가능 · 코드만 공개되고 일정 데이터는 Firebase에서 비번으로 보호됨)
2. 이 폴더 내용을 그대로 올리기 (GitHub Desktop → 폴더 지정 → Commit → Push)
3. 저장소 **Settings → Pages** → Source: `Deploy from a branch` · Branch: `main` / `/(root)` → Save

### 2. Firebase (데이터 저장 + 비밀번호)
1. <https://console.firebase.google.com> → 프로젝트 만들기 (예: `work-apps`)
2. **프로젝트 설정 → 내 앱 → 웹(</>)** 앱 추가 → 나오는 `firebaseConfig` 값을 `shared/firebase-config.js` 에 붙여넣기
3. **Authentication → 시작하기 → 이메일/비밀번호** 사용 설정
4. **Authentication → 사용자 → 사용자 추가** 로 2개 생성
   - 팀 공용 계정 · 이 비밀번호 = **팀 비번**
     ⚠ **반드시 제이가 실제로 받는 메일함**이어야 합니다. 공개 코드에 이메일이 보이므로 누구나 그 주소로 "비밀번호 재설정 메일"을 보낼 수 있고, 메일함 주인이 팀 비번을 바꿀 수 있습니다. 예: 본인 Gmail의 별칭 `내아이디+team@gmail.com`
   - 관리자 계정 (제이 본인 이메일 · 비번 분실 시 이 메일로 재설정)
   - 두 이메일을 `shared/firebase-config.js` 의 `TEAM_EMAIL`, `ADMIN_EMAIL` 에 적기
5. **Authentication → 설정 → 승인된 도메인** 에 `<깃허브아이디>.github.io` 추가
6. **Firestore Database → 데이터베이스 만들기** (프로덕션 모드 · 위치 `asia-northeast3 (서울)`)
7. **Firestore → 규칙** 탭에 `firestore.rules` 내용을 붙여넣고, 안의 두 이메일을 4번과 똑같이 바꾼 뒤 **게시**
   - 이메일은 `firebase-config.js`와 `firestore.rules` **두 곳이 같아야** 합니다. 다르면 "로그인은 되는데 권한 없음"이 됩니다.
   - `firestore.rules`를 고치면 **콘솔에도 다시 붙여넣고 게시**해야 적용됩니다 (저장소 파일만 바꾸면 적용 안 됨).

### 3. 공휴일 자동 갱신 (공공데이터포털)
1. <https://www.data.go.kr> → "한국천문연구원_특일 정보" 검색 → 활용신청 (무료, 보통 바로 승인)
2. 마이페이지에서 **일반 인증키(Decoding)** 복사
3. GitHub 저장소 **Settings → Secrets and variables → Actions → New repository secret**
   이름 `DATA_GO_KR_KEY` · 값 = 인증키
4. **Actions** 탭 → "공휴일 자동 갱신" → **Run workflow** 로 한 번 실행해 확인
   (이후 매월 1일 자동 실행 · 임시공휴일이 갑자기 생기면 여기서 바로 실행)

> 인증키는 GitHub 비밀 저장소에만 있고 사이트 코드에는 노출되지 않습니다. 2026–2027년 공휴일(노동절·제헌절 포함)은 기본값으로 이미 들어 있습니다.

### 4. 첫 사용
1. `.../work/weekly-schedule/` 접속 → **관리자 로그인**
2. **⚙ 관리 → 구성원** 에서 붙여넣기로 일괄 등록 (`파트, 이름` 한 줄씩)
3. 구성원을 등록하면 **사람마다 다른 임시 PIN(4자리)**이 한 번 표시됩니다 → 본인에게 전달
4. 팀원에게 주소와 팀 비번 공유 → 각자 이름 선택 → 임시 PIN → 새 PIN 설정

---

## 주간 활동 일정 사용법

- **주간 표 / 일자별 / 월간** 전환 · 파트별 필터 (출력은 필터와 상관없이 **항상 전원**)
- 평소엔 보기만 · **✏ 일정 입력**을 눌러야 편집 (다른 사람 것 대신 입력 가능 · 입력자 이름 기록)
- 칸을 누르면 그날 편집: 근무 · 오전반차 · 오후반차 · 반반차 · 연차 · 공가 · 대체휴무 · 휴무 · 글자는 **메모 한 칸** (공가는 필수)
- 토·일·공휴일·회사휴무는 기본 "휴무" → 근무로 바꿔 장소 입력 가능 (파란색 표시)
- **대체휴무**는 연차처럼 그냥 입력 · 어느 날 근무의 대체인지는 메모에 적기 (예: "13일 웨딩박람회 대체")
  - 휴일근무와 대체휴무를 자동으로 짝짓거나 잔여일을 계산하지 않습니다
- **전일 일정 복사**: 직전 근무일의 장소 4칸 + 메모 복사
- **⧉ 지난주 복사**: 지난주 근무 일정을 이번 주 빈 평일에 채움 (휴가류는 복사 안 함)
- **⬇ 이미지 출력**: PNG 저장 · 클립보드 복사(메일 붙여넣기) · 폰 공유
- 관리자: 구성원/파트 순서·이동, PIN 재발급, 회사 휴무일, 주차 마감, 명단 다시 반영, **전체 백업(JSON)**
- 이번 주·미래 주차는 항상 현재 구성원 기준, 지난 주차는 그 주 명단 그대로

### 보안 수준 (알아두기)
- 인터넷이 끊기면 화면 위에 빨간 줄로 알리고 저장을 막습니다 (15초 넘게 응답이 없어도 실패로 안내).
- 공용 PC에서는 로그인 화면의 **"이 기기에서 로그인 유지"를 해제**하세요 (브라우저를 닫으면 로그아웃).
- **팀 비번·관리자 비번**은 Firebase가 서버에서 막습니다 → 외부인은 데이터를 볼 수 없음
- **개인 PIN**은 "누가 입력하는지" 구분하고 실수를 막는 용도입니다. 진짜 보안 장치는 아닙니다:
  - "대신 입력"은 PIN 없이 다른 사람 일정을 고칠 수 있습니다 (입력자 이름은 기록됨)
  - 팀 비번을 아는 사람은 개발자 도구로 PIN 화면을 건너뛸 수 있습니다
  - 5번 틀리면 5분간 잠깁니다 (남이 일부러 틀려도 5분 뒤 풀림)
  - 본인만 고치게 하려면 사원별 Firebase 계정이 필요합니다
- 주차를 **마감**하면 사원은 수정 불가 (서버 규칙으로 막힘), 관리자만 수정 가능

### 데이터 구조 (Firestore)
```
apps/weekly/settings/main   parts[], companyHolidays{}, places[]
apps/weekly/members/{id}    name, partId, order, status, pinHash, pinTemp, failCount, lockUntil
apps/weekly/weeks/{2026-W51} roster[](그 주 명단), locked, updatedAt, updatedBy,
                            days{사원id{날짜{status, slots[4], memo, time, by}}}
apps/weekly/credits/...     (예전 대체휴무 적립 기록 · 지금은 사용 안 함)
```

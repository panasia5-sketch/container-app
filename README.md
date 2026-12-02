# Container Order Management

컨테이너 주문·구매를 관리하는 Next.js 웹 앱입니다.  
제품 마스터, PO(구매 주문) 등록, 엑셀 일괄 업로드, 구매 내역 조회를 지원합니다.

## 주요 기능

- **제품 관리** — 등록·수정, 품목 ID / Rate 검색, 최근 PO 표시, 구매 내역 조회, 조회 결과 엑셀 내보내기
- **구매/컨테이너 주문 등록** — PO 마스터 저장 후 엑셀로 품목 일괄 등록
- **구매 내역 조회** — PO별 품목 상세, PO 삭제
- **한/영 UI** — 화면 우측 상단에서 언어 전환
- **로그인** — Supabase Auth 이메일/비밀번호 로그인 (미로그인 시 접근 불가)

별도 제품 표면: **[PDF 고객 분류](/pdf)** (`/pdf`) — 컨테이너 주문 앱 메뉴와 분리된 독립 화면.

## 기술 스택

- [Next.js](https://nextjs.org/) 16 (App Router)
- [React](https://react.dev/) 19
- [Supabase](https://supabase.com/) (PostgreSQL)
- [Tailwind CSS](https://tailwindcss.com/) 4
- [SheetJS (xlsx)](https://sheetjs.com/) — 엑셀 업로드/다운로드

## 사전 요구 사항

- Node.js 20+
- npm
- Supabase 프로젝트

## 로컬 실행

### 1. 저장소 클론

```bash
git clone https://github.com/panasia5-sketch/container-app.git
cd container-app
```

### 2. 의존성 설치

```bash
npm install
```

### 3. 환경 변수 설정

`.env.example`을 복사해 `.env.local`을 만듭니다.

```bash
cp .env.example .env.local
```

Supabase 대시보드 → **Project Settings → API**에서 값을 입력합니다.

| 변수 | 설명 |
|------|------|
| `NEXT_PUBLIC_SUPABASE_URL` | Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon public key |
| `RESEND_API_KEY` | (PDF `/pdf` 발송) Resend API key |
| `RESEND_FROM_EMAIL` | (PDF 발송) 검증된 발신 주소, 예: `PDF Split <noreply@domain.com>` |

### 4. Supabase DB 스키마 적용

Supabase 대시보드 → **SQL Editor**에서 순서대로 실행합니다.

1. `supabase/schema.sql` — 전체 스키마
2. (기존 DB에 컬럼 추가 시) `supabase/migrations/` 아래 SQL 파일

### 5. Supabase Auth 설정

1. Supabase → **Authentication → Providers → Email** — Email 로그인·**회원가입(Sign up)** 활성화
2. (선택) **Authentication → Email → Confirm email** — 이메일 확인 필요 여부 설정
3. **Authentication → Users** — 관리자가 직접 계정 추가도 가능
3. SQL Editor에서 `supabase/migrations/add_auth_rls.sql` 실행 — **로그인한 사용자만** DB 접근 허용
4. SQL Editor에서 `supabase/migrations/add_user_profiles.sql` 실행 — **역할(권한) 테이블** 생성
5. SQL Editor에서 `supabase/migrations/add_admin_user_management.sql` 실행 — **관리자 계정 관리** RLS
6. (PDF 고객 이메일) SQL Editor에서 `supabase/migrations/add_customer_emails.sql` 실행

> RLS 마이그레이션 전에는 누구나 데이터 접근 가능합니다. 배포 전 반드시 실행하세요.

#### 사용자 역할 부여

최초 로그인·회원가입 시 기본 역할은 `viewer`(조회 전용)입니다.

**첫 관리자 지정** (SQL Editor, 1회):

```sql
update user_profiles set role = 'admin' where email = 'your@email.com';
```

**이후 관리자는 앱에서 관리**: 로그인 → **계정 관리** 탭 → 사용자별 역할 변경

| 역할 | 메뉴 | 주요 권한 |
|------|------|-----------|
| `admin` | 제품·구매·내역·**계정 관리** | 전체 CRUD + 사용자 역할 변경 |
| `manager` | 제품·구매·내역 | 전체 CRUD |
| `viewer` | 제품·내역 | 조회·엑셀 export만 |

메뉴·기능 권한은 `lib/auth/permissions.ts`에서 중앙 관리합니다.

> 비밀번호 초기화·계정 삭제는 [Supabase Authentication → Users](https://supabase.com/dashboard)에서 처리합니다.

### 6. 개발 서버 실행

```bash
npm run dev
```

브라우저에서 [http://localhost:3000](http://localhost:3000) 을 엽니다.

## PDF 도구 (독립 사이트 `/pdf`)

컨테이너 주문 관리와 **분리된** 제품 표면입니다. 북마크용 URL:

```text
http://localhost:3000/pdf
```

메뉴:
- **고객 코드 분류** — 페이지 하단(푸터) 고객 코드로 묶어 ZIP
- **페이지별 분할** — 페이지마다 개별 PDF로 나눈 ZIP (`원본-p001.pdf` …)

### 고객 코드 분류
1. `/pdf`로 접속해 로그인합니다 (주문 앱과 동일 Supabase Auth).
2. **고객 코드 분류** 메뉴에서 PDF를 업로드하면 서버가 각 페이지 **하단 푸터**에서 고객 코드를 읽습니다 (짧은 ALL-CAPS 코드 우선; 성명/주소와 구분).
3. 임베디드 텍스트를 우선 사용하고, 없으면 푸터를 렌더링해 OCR(Tesseract)합니다.
4. 같은 고객 코드 페이지는 ZIP으로 제공됩니다. 접미사가 있으면 `{고객코드}` + 공백 10칸 + `{접미사}.pdf` (예: `cpat          invoice.pdf`), 없으면 `{고객코드}.pdf`. 미식별 페이지는 `unknown`(+ 동일 규칙).

### 페이지별 분할
1. **페이지별 분할** 메뉴에서 PDF를 업로드합니다.
2. `POST /api/pdf-split-pages`가 페이지마다 단일 페이지 PDF를 만들어 ZIP으로 반환합니다.

**의존성 참고:** `pdf-lib`, `unpdf`, `@napi-rs/canvas`, `tesseract.js`, `jszip`, `resend`. API: `POST /api/pdf-classify`, `POST /api/pdf-split-pages`, `POST /api/pdf-send`.

**고객 이메일·발송**
1. Supabase에서 `add_customer_emails.sql` 실행
2. `.env.local`에 `RESEND_API_KEY`, `RESEND_FROM_EMAIL` 설정 (Resend에서 도메인/발신자 검증)
3. `/pdf`에서 고객 코드·이메일 등록 후 분류 → **고객에게 PDF 발송**
4. 권한: `pdf.emails.manage` / `pdf.emails.send` — admin·manager (viewer는 분류·다운로드만)

**Vercel/서버리스:** PDF 파싱은 `unpdf`(worker 인라인)를 사용합니다. Vercel 환경 변수에도 Resend 키를 넣으세요.

## 엑셀 업로드 형식

1행: 헤더, 2행부터 데이터.

| A | B | C | D | E | F | G | H |
|---|---|---|---|---|---|---|---|
| item_no | description | packaging | quantity | unit_price | duty | tax | rate |

- PO 마스터를 먼저 저장한 뒤, 해당 PO를 선택하고 엑셀을 업로드합니다.
- 업로드 시 해당 PO의 기존 품목은 **삭제 후 교체**됩니다.
- `products`에 없는 `item_no`는 자동 등록됩니다.

## npm 스크립트

| 명령 | 설명 |
|------|------|
| `npm run dev` | 개발 서버 |
| `npm run build` | 프로덕션 빌드 |
| `npm run start` | 빌드 결과 실행 |
| `npm run lint` | ESLint |

## 프로젝트 구조

```
app/
  page.tsx                           # 컨테이너 주문 관리 (/)
  pdf/page.tsx                       # PDF 도구 독립 사이트 (/pdf)
  components/ContainerOrderApp.tsx   # 주문 앱 UI
  components/PdfClassifyApp.tsx      # PDF 도구 셸 (메뉴)
  components/PdfSplitPagesPanel.tsx  # 페이지별 분할 UI
  api/pdf-classify/route.ts          # 고객 코드 분류 API
  api/pdf-split-pages/route.ts       # 페이지별 분할 API
lib/
  supabase.ts                        # Supabase 클라이언트
  pdf-classify.ts / pdfjs-node.ts    # PDF 분류 (unpdf)
  pdf-split-pages.ts                 # 페이지별 분할
  excel-purchase.ts                  # 구매 엑셀 파싱
  ...
supabase/
  schema.sql
  migrations/
```

## Vercel 배포

GitHub 연동 후 Vercel에서 Import하면 됩니다. 자세한 단계는 아래 **배포 가이드**를 참고하세요.

### Vercel 환경 변수

| Name | Value |
|------|-------|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key |
| `RESEND_API_KEY` | Resend API key (PDF email) |
| `RESEND_FROM_EMAIL` | Verified from address |

> `NEXT_PUBLIC_` 변수는 브라우저에 노출됩니다. Supabase **anon key**는 클라이언트용이며, RLS 정책으로 접근을 제한하세요.

## 보안 참고

- `.env.local`은 Git에 커밋하지 마세요 (`.gitignore`에 포함됨).
- `add_auth_rls.sql` 적용 후 **로그인한 사용자만** 데이터 CRUD 가능합니다.
- 사용자 계정은 Supabase 대시보드에서 관리자가 생성합니다.

## License

Private / internal use.

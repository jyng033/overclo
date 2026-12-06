const GOOGLE_FORM_URL =
  "https://docs.google.com/forms/d/e/1FAIpQLScAx_S1mUqAah4lCHf_cWqYDaqWPwYMrz6y2z48mMWDA74tMg/formResponse";

const FORM_FIELDS = {
  brand: "entry.1648909042",
  name: "entry.1029724008",
  phone: "entry.595797541",
  email: "entry.1463977824",
  message: "entry.911862151",
  route: "entry.477834280",
  privacy_consent: "entry.2136989800",
  utm_source: "entry.605794485",
  utm_medium: "entry.1409320049",
  utm_campaign: "entry.1335542580",
  utm_content: "entry.422672465",
  utm_term: "entry.1524869383",
  landing_version: "entry.1553532969",
  landing_url: "entry.1439388305",
};

const PROJECT_ENTRY = "entry.1844343421";
const PROJECTS = new Set([
  "홈페이지 제작",
  "제품 브랜딩",
  "상세페이지 제작",
  "블로그 디자인",
  "패키지 디자인",
  "광고영상/AI영상",
  "블로그 체험단·SNS 바이럴 광고",
  "웹앱/모바일 앱 제작",
  "기타",
]);
const UNCONFIRMED_MESSAGE = "접수 여부를 확인하지 못했습니다. 카카오톡이나 문자로 접수 여부를 확인해 주세요.";
const RETRY_MESSAGE =
  "문의가 접수되지 않았습니다. 페이지를 새로 고친 뒤 다시 제출해 주세요. 계속 안 되면 카카오톡이나 문자로 문의해 주세요.";

// 스팸 차단 기준
// - 허니팟(company_url): 사람에게는 보이지 않는 필드. 값이 있으면 봇입니다.
// - 최소 체류 시간: 폼이 뜬 뒤 3초 안에 제출된 경우 봇으로 봅니다.
// - 오탐이 나지 않도록 신호를 좁게 잡고, 확실한 패턴만 차단합니다.
const MIN_FORM_FILL_MS = 3000;
// 기기 시계 오차를 감안해 미래 시각은 5분 넘게 어긋날 때만 문제로 봅니다.
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);
// 로컬파트(@ 앞)에 점이 3개 이상인 gmail 주소는 봇이 만드는 형태입니다.
const GMAIL_LOCAL_DOT_LIMIT = 3;
const TEXT_FIELDS = ["brand", "name", "message", "route"];
const RANDOM_TOKEN = {
  // 예: mXhxowGwrZLnRYxAheTZkUvv, MyDZebzotMrMIprOKVMg
  strong: { minLength: 14, minFlips: 4 },
  // 9개 프로젝트를 모두 고른 제출에서만 함께 쓰는 보조 신호
  weak: { minLength: 10, minFlips: 3 },
};

const TIMING_REASONS = new Set(["missing_form_time", "too_fast", "future_form_time"]);

function reply(status, body) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function normalizeInput(input) {
  const fields = Object.fromEntries(
    Object.keys(FORM_FIELDS).map((name) => [
      name,
      typeof input?.[name] === "string" ? input[name].trim() : "",
    ]),
  );
  const projects = Array.isArray(input?.project) ? [...new Set(input.project)] : [];
  return { fields, projects };
}

// 대소문자가 바뀌는 횟수. 사람이 만든 이름(OvercloStudio = 1회)은 적고,
// 무작위 문자열(mXhxowGwrZLnRYxAheTZkUvv = 14회)은 많습니다.
function countCaseFlips(token) {
  let flips = 0;
  for (let i = 1; i < token.length; i += 1) {
    const previous = token[i - 1];
    const current = token[i];
    const previousUpper = previous >= "A" && previous <= "Z";
    const currentUpper = current >= "A" && current <= "Z";
    if (previousUpper !== currentUpper) flips += 1;
  }
  return flips;
}

function isRandomLetterToken(token, { minLength, minFlips }) {
  return token.length >= minLength && /^[A-Za-z]+$/.test(token) && countCaseFlips(token) >= minFlips;
}

function findRandomToken(fields, options) {
  for (const name of TEXT_FIELDS) {
    const value = fields[name];
    if (!value) continue;
    for (const token of value.split(/\s+/)) {
      if (isRandomLetterToken(token, options)) return { field: name, token };
    }
  }
  return null;
}

function gmailLocalDotCount(email) {
  const at = email.lastIndexOf("@");
  if (at < 1) return 0;
  if (!GMAIL_DOMAINS.has(email.slice(at + 1).trim().toLowerCase())) return 0;
  return (email.slice(0, at).match(/\./g) || []).length;
}

// 한국 번호는 0으로 시작하거나(010, 02, 070) 1로 시작하고(1588, 1600),
// 국제번호는 +로 시작합니다. 0도 1도 +도 없는 순수 10자리 숫자는 봇이 만든 번호입니다.
function looksLikeForeignTenDigitNumber(phone) {
  return /^[2-9]\d{9}$/.test(phone);
}

/**
 * 봇으로 판단되는 제출이면 차단 사유를, 정상 제출이면 null을 돌려줍니다.
 * 이 함수는 Google Forms로 아무것도 보내지 않습니다.
 */
export function detectSpam({ fields, projects, companyUrl, formLoadedAt, now = Date.now() }) {
  if (typeof companyUrl === "string" && companyUrl.trim()) return "honeypot";

  const loadedAtRaw = typeof formLoadedAt === "number" || typeof formLoadedAt === "string"
    ? String(formLoadedAt).trim()
    : "";
  const loadedAt = Number(loadedAtRaw);
  if (!loadedAtRaw || !Number.isFinite(loadedAt)) return "missing_form_time";
  const elapsed = now - loadedAt;
  if (elapsed >= 0 && elapsed < MIN_FORM_FILL_MS) return "too_fast";
  if (elapsed < -MAX_CLOCK_SKEW_MS) return "future_form_time";

  const randomToken = findRandomToken(fields, RANDOM_TOKEN.strong);
  if (randomToken) return `random_token:${randomToken.field}`;
  if (gmailLocalDotCount(fields.email) >= GMAIL_LOCAL_DOT_LIMIT) return "gmail_dotted_local";
  if (looksLikeForeignTenDigitNumber(fields.phone)) return "phone_not_korean";

  // 9개 프로젝트를 전부 고르는 제출은 사람에게도 드물게 있습니다(전체 리뉴얼 문의).
  // 그 자체로는 차단하지 않고, 아래 보조 신호가 겹칠 때만 차단합니다.
  if (projects.length === PROJECTS.size) {
    if (findRandomToken(fields, RANDOM_TOKEN.weak)) return "all_projects_random_token";
    // 예: Xk29fLmQ7pZr (글자·숫자가 섞이고 대소문자·숫자가 여러 번 뒤바뀐 한 단어)
    const looksLikeRandomId = TEXT_FIELDS.slice(0, 2).some(
      (name) =>
        /^[A-Za-z0-9]{10,}$/.test(fields[name]) &&
        (fields[name].match(/[A-Z]/g) || []).length >= 3 &&
        (fields[name].match(/[a-z]/g) || []).length >= 3 &&
        /\d/.test(fields[name]),
    );
    if (looksLikeRandomId) return "all_projects_random_id";
  }

  return null;
}

export async function POST(request) {
  let input;
  try {
    input = await request.json();
  } catch {
    return reply(400, { accepted: false, message: "문의 입력값을 확인해 주세요." });
  }

  const { fields, projects } = normalizeInput(input);
  const phoneDigits = fields.phone.replace(/\D/g, "");

  // 실제 문의(Google Forms)로는 아무것도 보내지 않습니다.
  const spamReason = detectSpam({
    fields,
    projects,
    companyUrl: input?.company_url,
    formLoadedAt: input?.form_loaded_at,
  });
  if (spamReason) {
    console.warn(`[contact] 스팸 제출 차단: ${spamReason}`);
    // 허니팟·스팸 패턴은 봇이 확실하므로 조용히 성공으로 응답해 재시도 루프를 만들지 않습니다.
    if (TIMING_REASONS.has(spamReason)) {
      // 폼 시각이 없는 제출은 예전에 열어 둔 페이지에서 온 실제 문의일 수 있어,
      // 조용히 버리지 않고 새로 고쳐 다시 제출하도록 안내합니다(Google Forms로는 보내지 않음).
      return reply(422, { accepted: false, message: RETRY_MESSAGE });
    }
    return reply(200, { accepted: true });
  }

  if (!fields.brand || !/^[^\s@]+@[^\s@]+$/.test(fields.email) || fields.privacy_consent !== "동의") {
    return reply(422, { accepted: false, message: "회사명, 이메일, 개인정보 동의 여부를 확인해 주세요." });
  }
  if (!/^\+?[\d\s().-]+$/.test(fields.phone) || !/^\d{8,15}$/.test(phoneDigits)) {
    return reply(422, { accepted: false, message: "연락처는 숫자 8~15자리로 입력해 주세요." });
  }
  if (!projects.length || !projects.every((project) => PROJECTS.has(project))) {
    return reply(422, { accepted: false, message: "원하시는 프로젝트를 하나 이상 선택해 주세요." });
  }

  const body = new FormData();
  for (const [name, entry] of Object.entries(FORM_FIELDS)) {
    const value = fields[name] || (name.startsWith("utm_") ? "direct" : "");
    if (value) body.append(entry, value);
  }
  for (const project of projects) {
    if (project === "기타") {
      body.append(PROJECT_ENTRY, "__other_option__");
      body.append(`${PROJECT_ENTRY}.other_option_response`, project);
    } else {
      body.append(PROJECT_ENTRY, project);
    }
  }

  try {
    const upstream = await fetch(GOOGLE_FORM_URL, {
      method: "POST",
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
    });
    if (upstream.status === 400) {
      return reply(422, { accepted: false, message: "문의가 접수되지 않았습니다. 입력 내용을 확인한 뒤 다시 제출해 주세요." });
    }
    // Google Forms는 응답이 저장된 뒤에만 확인 화면을 반환합니다.
    if (upstream.ok && /<div\b[^>]*\bclass="[^"]*\bvHW8K\b[^"]*"/i.test(await upstream.text())) {
      return reply(200, { accepted: true });
    }
  } catch {
    // 전송 완료 여부가 불명확하므로 요청을 자동 재시도하지 않습니다.
  }
  return reply(502, { accepted: false, message: UNCONFIRMED_MESSAGE });
}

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

function reply(status, body) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request) {
  let input;
  try {
    input = await request.json();
  } catch {
    return reply(400, { accepted: false, message: "문의 입력값을 확인해 주세요." });
  }

  const fields = Object.fromEntries(
    Object.keys(FORM_FIELDS).map((name) => [
      name,
      typeof input?.[name] === "string" ? input[name].trim() : "",
    ]),
  );
  const projects = Array.isArray(input?.project) ? [...new Set(input.project)] : [];
  const phoneDigits = fields.phone.replace(/\D/g, "");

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

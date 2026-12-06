import test from "node:test";
import assert from "node:assert/strict";

import { POST, detectSpam, normalizeInput } from "./contact.mjs";

const SLOW = 60_000; // 로드 후 60초 뒤 제출

function submission(overrides = {}) {
  return {
    brand: "포네",
    name: "홍길동",
    phone: "010-1234-5678",
    email: "test@naver.com",
    message: "홈페이지 제작 문의드립니다.",
    route: "네이버 검색",
    privacy_consent: "동의",
    project: ["홈페이지 제작"],
    utm_source: "direct",
    utm_medium: "direct",
    utm_campaign: "direct",
    utm_content: "direct",
    utm_term: "direct",
    landing_version: "v1",
    landing_url: "/",
    company_url: "",
    form_loaded_at: String(Date.now() - SLOW),
    ...overrides,
  };
}

// 실제 Google Forms로 요청이 나가지 않도록 fetch를 갈아 끼웁니다.
function installFetchMock({ ok = true } = {}) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    const body = ok
      ? '<html><body><div class="freebirdFormviewerViewResponseConfirmationMessage vHW8K">응답이 기록되었습니다.</div></body></html>'
      : "<html><body>error</body></html>";
    return new Response(body, { status: ok ? 200 : 500 });
  };
  return { calls, restore: () => { globalThis.fetch = original; } };
}

function request(payload) {
  return new Request("https://example.com/api/contact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

const ALL_PROJECTS = [
  "홈페이지 제작",
  "제품 브랜딩",
  "상세페이지 제작",
  "블로그 디자인",
  "패키지 디자인",
  "광고영상/AI영상",
  "블로그 체험단·SNS 바이럴 광고",
  "웹앱/모바일 앱 제작",
  "기타",
];

// ── 실제 스팸 3건: Google Forms 호출 없이 차단 ──────────────────────────────
const recentSpam = [
  {
    label: "스팸 1 (mXhxowGwrZLnRYxAheTZkUvv)",
    payload: submission({
      brand: "mXhxowGwrZLnRYxAheTZkUvv",
      name: "",
      phone: "5022643667",
      email: "i.xe.b.i.r.u.j48@gmail.com",
      message: "",
      route: "",
      project: ALL_PROJECTS,
    }),
  },
  {
    label: "스팸 2 (MyDZebzotMrMIprOKVMg)",
    payload: submission({
      brand: "MyDZebzotMrMIprOKVMg",
      name: "MyDZebzotMrMIprOKVMg",
      phone: "5841720936",
      email: "q.w.e.r.t.y.2024@gmail.com",
      message: "MyDZebzotMrMIprOKVMg",
      route: "MyDZebzotMrMIprOKVMg",
      project: ALL_PROJECTS,
    }),
  },
  {
    label: "스팸 3 (iq.u.y.ola.foz83.4@gmail.com)",
    payload: submission({
      brand: "PqLmZtVrNbXkHdWs",
      name: "PqLmZtVrNbXkHdWs",
      phone: "7318462205",
      email: "iq.u.y.ola.foz83.4@gmail.com",
      message: "",
      route: "PqLmZtVrNbXkHdWs",
      project: ALL_PROJECTS,
    }),
  },
  {
    label: "스팸 4 (체류시간만 짧은 동일 패턴)",
    payload: submission({
      brand: "bXkQpLmZtVrNbXkHd",
      name: "",
      phone: "3741029865",
      email: "x.y.z.q.1@gmail.com",
      message: "",
      route: "",
      project: ALL_PROJECTS,
    }),
  },
];

for (const { label, payload } of recentSpam) {
  test(`${label} → 차단되고 Google Forms 호출이 없다`, async () => {
    const mock = installFetchMock();
    try {
      const response = await POST(request(payload));
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.equal(body.accepted, true);
      assert.equal(mock.calls.length, 0, "Google Forms로 요청이 나가면 안 됩니다");
    } finally {
      mock.restore();
    }
  });
}

test("허니팟(company_url)이 채워지면 차단", async () => {
  const mock = installFetchMock();
  try {
    const response = await POST(request(submission({ company_url: "https://spam.example" })));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).accepted, true);
    assert.equal(mock.calls.length, 0);
  } finally {
    mock.restore();
  }
});

test("form_loaded_at이 없거나 숫자가 아니면 Google Forms로 보내지 않고 재제출 안내", async () => {
  const mock = installFetchMock();
  try {
    const missing = submission();
    delete missing.form_loaded_at;
    for (const payload of [missing, submission({ form_loaded_at: "빠른 제출" }), submission({ form_loaded_at: "" })]) {
      const response = await POST(request(payload));
      const body = await response.json();
      assert.equal(response.status, 422);
      assert.equal(body.accepted, false);
      assert.match(body.message, /다시 제출/);
    }
    assert.equal(mock.calls.length, 0);
  } finally {
    mock.restore();
  }
});

test("로드 후 3초 이내 제출은 Google Forms로 보내지 않는다", async () => {
  const mock = installFetchMock();
  try {
    const response = await POST(request(submission({ form_loaded_at: String(Date.now()) })));
    assert.equal(response.status, 422);
    assert.equal(mock.calls.length, 0);
  } finally {
    mock.restore();
  }
});

test("같은 탭에서 3초 뒤 재제출하면 정상 접수", async () => {
  const mock = installFetchMock();
  try {
    const loadedAt = Date.now() - 3200;
    const response = await POST(request(submission({ form_loaded_at: String(loadedAt) })));
    assert.equal(response.status, 200);
    assert.equal(mock.calls.length, 1);
  } finally {
    mock.restore();
  }
});

test("기기 시계가 조금 앞서 있어도(5분 이내) 정상 접수", async () => {
  const mock = installFetchMock();
  try {
    const response = await POST(request(submission({ form_loaded_at: String(Date.now() + 2000) })));
    assert.equal(response.status, 200);
    assert.equal(mock.calls.length, 1);
  } finally {
    mock.restore();
  }
});

// ── 정상 문의: 그대로 통과해 Google Forms로 전달 ───────────────────────────
const legitCases = [
  {
    label: "한국어 정상 문의",
    payload: submission(),
  },
  {
    label: "영문 브랜드·이름 (OvercloStudio)",
    payload: submission({
      brand: "OvercloStudio",
      name: "John Kim",
      phone: "+82 10-1234-5678",
      email: "john.kim@company.co.kr",
      message: "We need a brand website renewal.",
      route: "Google search",
    }),
  },
  {
    label: "점 2개짜리 gmail (정상)",
    payload: submission({ email: "kim.lee.park@gmail.com" }),
  },
  {
    label: "0 없이 입력한 10자리 휴대폰 번호 (1012345678)",
    payload: submission({ phone: "1012345678" }),
  },
  {
    label: "1588 대표번호",
    payload: submission({ phone: "1588-5101" }),
  },
  {
    label: "9개 프로젝트 전부 선택 + 정상 정보",
    payload: submission({
      brand: "지구상회",
      name: "김지구",
      phone: "042-123-4567",
      email: "hello@jigu.co.kr",
      message: "브랜딩부터 홈페이지까지 함께 하고 싶습니다.",
      project: ALL_PROJECTS,
    }),
  },
  {
    label: "9개 프로젝트 전부 선택 + 점 2개 gmail",
    payload: submission({
      brand: "오버클로 협업사",
      phone: "010-2222-3333",
      email: "kim.lee.park@gmail.com",
      project: ALL_PROJECTS,
    }),
  },
  {
    label: "9개 프로젝트 전부 선택 + 숫자가 들어간 브랜드명(Cafe24Official)",
    payload: submission({
      brand: "Cafe24Official",
      phone: "070-1234-5678",
      email: "help@cafe24.com",
      project: ALL_PROJECTS,
    }),
  },
  {
    label: "긴 영문 브랜드명 (Kakao Ventures Labs)",
    payload: submission({
      brand: "Kakao Ventures Labs",
      email: "contact@kakaoventures.com",
      message: "Consectetur adipiscing elit, 홈페이지 제작 문의입니다.",
      phone: "02-6000-1234",
    }),
  },
];

for (const { label, payload } of legitCases) {
  test(`정상 문의 통과: ${label}`, async () => {
    const mock = installFetchMock();
    try {
      const response = await POST(request(payload));
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));
      assert.equal(body.accepted, true);
      assert.equal(mock.calls.length, 1, "정상 문의는 Google Forms로 1회 전달되어야 합니다");
      assert.match(mock.calls[0].url, /formResponse/);
      const form = mock.calls[0].init.body;
      assert.equal(form.get("entry.1648909042"), payload.brand);
      assert.equal(form.get("entry.595797541"), payload.phone);
      assert.equal(form.get("entry.1463977824"), payload.email);
    } finally {
      mock.restore();
    }
  });
}

test("9개 전체 선택 + 글자·숫자가 뒤섞인 무작위 브랜드명도 차단", async () => {
  const mock = installFetchMock();
  try {
    const response = await POST(
      request(
        submission({
          brand: "Xk29fLmQ7pZr",
          phone: "010-1111-2222",
          email: "abc@gmail.com",
          project: ALL_PROJECTS,
        }),
      ),
    );
    assert.equal(response.status, 200);
    assert.equal((await response.json()).accepted, true);
    assert.equal(mock.calls.length, 0);
  } finally {
    mock.restore();
  }
});

test("필수값이 빠진 정상 요청은 기존처럼 422", async () => {
  const mock = installFetchMock();
  try {
    const response = await POST(request(submission({ privacy_consent: "" })));
    assert.equal(response.status, 422);
    assert.equal((await response.json()).accepted, false);
    assert.equal(mock.calls.length, 0);
  } finally {
    mock.restore();
  }
});

test("Google Forms 오류 응답은 기존처럼 502", async () => {
  const mock = installFetchMock({ ok: false });
  try {
    const response = await POST(request(submission()));
    assert.equal(response.status, 502);
    assert.equal(mock.calls.length, 1);
  } finally {
    mock.restore();
  }
});

// ── 판별 함수 단위 확인 ───────────────────────────────────────────────────
test("detectSpam: 실제 스팸 사유가 잡힌다", () => {
  const spam = normalizeInput({
    brand: "mXhxowGwrZLnRYxAheTZkUvv",
    phone: "5022643667",
    email: "i.xe.b.i.r.u.j48@gmail.com",
    project: ALL_PROJECTS,
  });
  const reason = detectSpam({
    ...spam,
    companyUrl: "",
    formLoadedAt: String(Date.now() - SLOW),
  });
  assert.ok(reason, "차단 사유가 있어야 합니다");
});

test("detectSpam: 정상 제출은 사유가 없다", () => {
  const legit = normalizeInput({ ...submission(), form_loaded_at: undefined });
  assert.equal(
    detectSpam({ ...legit, companyUrl: "", formLoadedAt: String(Date.now() - SLOW) }),
    null,
  );
});

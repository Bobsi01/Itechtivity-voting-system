import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import { Counter, Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'https://itech2027-voting.appwrite.network';

const testData = new SharedArray('stress-data', function () {
  return [JSON.parse(open('./stress-test-data.json'))];
})[0];

// Per-role latency tracking
const adminLatency = new Trend('role_admin_duration', true);
const registrationLatency = new Trend('role_registration_duration', true);
const pdfLatency = new Trend('role_pdf_duration', true);
const voteLatency = new Trend('role_vote_duration', true);
const browseLatency = new Trend('role_browse_duration', true);
const status2xx = new Counter('http_status_2xx');
const status400 = new Counter('http_status_400');
const status401 = new Counter('http_status_401');
const status403 = new Counter('http_status_403');
const status404 = new Counter('http_status_404');
const status409 = new Counter('http_status_409');
const rateLimitedResponses = new Counter('http_429_rate_limited');
const status5xx = new Counter('http_status_5xx');
const statusNetworkErr = new Counter('http_status_network_err');

export const options = {
  discardResponseBodies: true,
  scenarios: {
    // 4 Admin users monitoring throughout the 5m stepped climb
    admins: {
      executor: 'constant-vus',
      vus: 4,
      duration: '5m',
      exec: 'adminScenario',
    },
    // 2 Registration booth clerks continuously registering users for 5m
    registration: {
      executor: 'constant-vus',
      vus: 2,
      duration: '5m',
      exec: 'registrationScenario',
    },
    // 2 Production staff generating PDF batches across 5m
    pdf_generation: {
      executor: 'constant-vus',
      vus: 2,
      duration: '5m',
      exec: 'pdfScenario',
    },
    // Gradual stepped climb across 5 minutes (total VUs: 1,000 -> 1,500 -> 2,000 -> 3,000 -> 4,000)
    booth_scanners: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '20s', target: 150 },
        { duration: '40s', target: 150 }, // Step 1 (1,000 total)
        { duration: '20s', target: 225 },
        { duration: '40s', target: 225 }, // Step 2 (1,500 total)
        { duration: '20s', target: 300 },
        { duration: '40s', target: 300 }, // Step 3 (2,000 total)
        { duration: '20s', target: 450 },
        { duration: '40s', target: 450 }, // Step 4 (3,000 total)
        { duration: '20s', target: 600 },
        { duration: '40s', target: 600 }, // Step 5 (4,000 total)
      ],
      exec: 'boothScannerScenario',
    },
    public_browsing: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '20s', target: 842 },
        { duration: '40s', target: 842 }, // Step 1 (1,000 total)
        { duration: '20s', target: 1267 },
        { duration: '40s', target: 1267 }, // Step 2 (1,500 total)
        { duration: '20s', target: 1692 },
        { duration: '40s', target: 1692 }, // Step 3 (2,000 total)
        { duration: '20s', target: 2542 },
        { duration: '40s', target: 2542 }, // Step 4 (3,000 total)
        { duration: '20s', target: 3392 },
        { duration: '40s', target: 3392 }, // Step 5 (4,000 total)
      ],
      exec: 'publicBrowsingScenario',
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<15000'],
  },
};

function randBetween(min, max) {
  return min + Math.random() * (max - min);
}

function randInt(min, max) {
  return Math.floor(randBetween(min, max + 1));
}

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function shuffle(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function trackStatus(res) {
  if (res.status === 0) statusNetworkErr.add(1);
  else if (res.status >= 200 && res.status < 300) status2xx.add(1);
  else if (res.status === 400) status400.add(1);
  else if (res.status === 401) status401.add(1);
  else if (res.status === 403) status403.add(1);
  else if (res.status === 404) status404.add(1);
  else if (res.status === 409) status409.add(1);
  else if (res.status === 429) rateLimitedResponses.add(1);
  else if (res.status >= 500) status5xx.add(1);
}

export function adminScenario() {
  const headers = { Cookie: testData.cookies.admin };

  group('admin_dashboard', function () {
    if (Math.random() < 0.45) {
      const page = pickRandom(['/admin', '/presentation', '/notifications']);
      const pageRes = http.get(`${BASE_URL}${page}`, { headers });
      adminLatency.add(pageRes.timings.duration);
      trackStatus(pageRes);
      check(pageRes, { 'admin page 200': (r) => r.status === 200 });
      sleep(randBetween(0.4, 2.0));
    }

    const randomCardSerial = pickRandom(testData.unboundCardSerials);
    const endpoints = shuffle([
      '/api/admin/stats',
      '/api/admin/booths',
      '/api/admin/audit-logs',
      '/api/admin/config',
      `/api/admin/cards?serial=${encodeURIComponent(randomCardSerial)}`,
      '/api/admin/programs',
    ]);

    const count = randInt(1, 4);
    for (let i = 0; i < count; i++) {
      const res = http.get(`${BASE_URL}${endpoints[i]}`, { headers });
      adminLatency.add(res.timings.duration);
      trackStatus(res);
      check(res, { 'admin API 200': (r) => r.status === 200 });
      sleep(randBetween(0.2, 1.5));
    }
  });

  sleep(randBetween(2.0, 9.0));
}

export function registrationScenario() {
  const headers = {
    Cookie: testData.cookies.registration,
    'Content-Type': 'application/json',
  };

  group('registration_clerk', function () {
    if (Math.random() < 0.35) {
      const page = pickRandom(['/registration', '/validate']);
      const pageRes = http.get(`${BASE_URL}${page}`, { headers });
      registrationLatency.add(pageRes.timings.duration);
      trackStatus(pageRes);
      check(pageRes, { 'registration page 200': (r) => r.status === 200 });
      sleep(randBetween(0.4, 1.8));
    }

    if (Math.random() < 0.25) {
      const histRes = http.get(`${BASE_URL}/api/history`, { headers });
      registrationLatency.add(histRes.timings.duration);
      trackStatus(histRes);
    }

    const buyerTypes = ['CSD_STUDENT', 'NON_CSD_STUDENT', 'VISITOR', 'ALUMNI'];
    const paymentMethods = ['CASH', 'GCASH', 'COMPLIMENTARY'];
    const programs = ['BSCS', 'BSIT', 'BSIS', 'BSCPE'];
    const sections = ['1A', '2B', '3A', '3B', '4A', '4B'];

    const buyerType = pickRandom(buyerTypes);
    const paymentMethod = pickRandom(paymentMethods);
    const bundleSize = randInt(1, 4);

    const cardSerials = [];
    for (let i = 0; i < bundleSize; i++) {
      const serial = pickRandom(testData.unboundCardSerials);
      if (!cardSerials.includes(serial)) {
        cardSerials.push(serial);
      }
    }

    const idempotencyKey = `stress-reg-${testData.runTag}-${__VU}-${__ITER}-${randInt(1000, 99999)}`;

    const payload = {
      buyerType,
      paymentMethod,
      buyerName: `Visitor ${__VU}-${__ITER}-${randInt(10, 99)}`,
      studentNumber:
        buyerType === 'CSD_STUDENT' || buyerType === 'NON_CSD_STUDENT'
          ? `2027-${String(__VU).padStart(2, '0')}${String(randInt(100, 999))}`
          : null,
      program:
        buyerType === 'CSD_STUDENT' || buyerType === 'NON_CSD_STUDENT'
          ? pickRandom(programs)
          : null,
      yearAndSection:
        buyerType === 'CSD_STUDENT' || buyerType === 'NON_CSD_STUDENT'
          ? pickRandom(sections)
          : null,
      affiliation: buyerType === 'VISITOR' ? pickRandom(['Industry Guest', 'Parent', 'Partner']) : null,
      contactInfo: Math.random() < 0.4 ? `0917${randInt(1000000, 9999999)}` : null,
      cardSerials,
    };

    const res = http.post(`${BASE_URL}/api/registration/bind`, JSON.stringify(payload), {
      headers: { ...headers, 'Idempotency-Key': idempotencyKey },
    });
    registrationLatency.add(res.timings.duration);
    trackStatus(res);

    check(res, {
      'registration bind handled': (r) =>
        r.status === 200 || r.status === 409 || r.status === 400 || r.status === 429,
    });
  });

  sleep(randBetween(2.5, 10.0));
}

export function pdfScenario() {
  const headers = {
    Cookie: testData.cookies.production,
    'Content-Type': 'application/json',
  };

  group('production_pdf', function () {
    if (Math.random() < 0.5) {
      const pageRes = http.get(`${BASE_URL}/production`, { headers });
      pdfLatency.add(pageRes.timings.duration);
      trackStatus(pageRes);
      check(pageRes, { 'production page 200': (r) => r.status === 200 });
    }

    const filesRes = http.get(`${BASE_URL}/api/production/files`, { headers });
    pdfLatency.add(filesRes.timings.duration);
    trackStatus(filesRes);
    check(filesRes, { 'production files 200': (r) => r.status === 200 });

    if (Math.random() < 0.3) {
      const calRes = http.get(`${BASE_URL}/api/production/calibration`, { headers });
      pdfLatency.add(calRes.timings.duration);
      trackStatus(calRes);
    }

    sleep(randBetween(1.0, 4.0));

    const totalCards = pickRandom([4, 8, 12, 16]);
    const genRes = http.post(
      `${BASE_URL}/api/production/generate`,
      JSON.stringify({ totalCards }),
      { headers }
    );
    pdfLatency.add(genRes.timings.duration);
    trackStatus(genRes);

    check(genRes, {
      'pdf generate 200 or rate-limited': (r) => r.status === 200 || r.status === 429,
    });
  });

  sleep(randBetween(13.0, 24.0));
}

export function boothScannerScenario() {
  const scanner = testData.scanners[(__VU - 1) % testData.scanners.length];
  const headers = {
    Cookie: scanner.cookie,
    'Content-Type': 'application/json',
  };

  group('booth_scanner', function () {
    const preRoll = Math.random();
    if (preRoll < 0.12) {
      const pageRes = http.get(`${BASE_URL}/exhibitor`, { headers });
      voteLatency.add(pageRes.timings.duration);
      trackStatus(pageRes);
      sleep(randBetween(0.4, 1.2));
    } else if (preRoll < 0.25) {
      const boothRes = http.get(`${BASE_URL}/api/exhibitor/booth`, { headers });
      voteLatency.add(boothRes.timings.duration);
      trackStatus(boothRes);
      check(boothRes, { 'exhibitor booth 200 or 403': (r) => r.status === 200 || r.status === 403 });
      sleep(randBetween(0.3, 1.0));
    }

    const scansInTurn = Math.random() < 0.2 ? 2 : 1;

    for (let s = 0; s < scansInTurn; s++) {
      const stub = pickRandom(testData.votePayloads);
      const roll = Math.random();

      let qrPayload = stub.qrPayload;
      if (roll >= 0.7 && roll < 0.95) {
        qrPayload = stub.manualCode;
      } else if (roll >= 0.95) {
        qrPayload = `${stub.stubSerial}.BADPIN99`;
      }

      const idempotencyKey = `stress-vote-${testData.runTag}-${__VU}-${__ITER}-${s}-${randInt(1000, 99999)}`;

      const res = http.post(
        `${BASE_URL}/api/vote`,
        JSON.stringify({ qrPayload, boothId: scanner.boothId }),
        { headers: { ...headers, 'Idempotency-Key': idempotencyKey } }
      );
      voteLatency.add(res.timings.duration);
      trackStatus(res);

      check(res, {
        'vote handled cleanly': (r) =>
          r.status === 200 || r.status === 400 || r.status === 409 || r.status === 429,
      });

      if (Math.random() < 0.1 && roll < 0.95) {
        sleep(randBetween(0.2, 1.1));
        const retryRes = http.post(
          `${BASE_URL}/api/vote`,
          JSON.stringify({ qrPayload, boothId: scanner.boothId }),
          { headers: { ...headers, 'Idempotency-Key': idempotencyKey } }
        );
        voteLatency.add(retryRes.timings.duration);
        trackStatus(retryRes);
        check(retryRes, {
          'idempotent retry handled': (r) =>
            r.status === 200 || r.status === 409 || r.status === 429,
        });
      }

      if (s < scansInTurn - 1) {
        sleep(randBetween(0.6, 1.8));
      }
    }
  });

  sleep(Math.random() < 0.7 ? randBetween(1.5, 5.0) : randBetween(5.5, 11.0));
}

export function publicBrowsingScenario() {
  const journey = Math.random();

  if (journey < 0.50) {
    group('visitor_projects', function () {
      const pagesToVisit = shuffle([
        '/',
        '/projects',
        '/projects?view=map',
        '/projects?view=awards',
        '/projects?view=rules',
      ]).slice(0, randInt(2, 4));

      for (const p of pagesToVisit) {
        const res = http.get(`${BASE_URL}${p}`);
        browseLatency.add(res.timings.duration);
        trackStatus(res);
        check(res, { 'public page 200': (r) => r.status === 200 });
        sleep(randBetween(0.8, 3.5));
      }
    });
    sleep(randBetween(1.5, 7.0));
  } else if (journey < 0.72) {
    group('visitor_notifications', function () {
      const notifs = http.get(`${BASE_URL}/notifications`);
      browseLatency.add(notifs.timings.duration);
      trackStatus(notifs);
      check(notifs, { 'GET /notifications 200': (r) => r.status === 200 });

      sleep(randBetween(1.0, 4.0));

      const view = pickRandom(['/projects', '/projects?view=awards', '/']);
      const nextRes = http.get(`${BASE_URL}${view}`);
      browseLatency.add(nextRes.timings.duration);
      trackStatus(nextRes);
      check(nextRes, { 'follow-up page 200': (r) => r.status === 200 });
    });
    sleep(randBetween(2.0, 8.0));
  } else if (journey < 0.90) {
    group('visitor_validate_card', function () {
      if (Math.random() < 0.7) {
        const valPage = http.get(`${BASE_URL}/validate`);
        browseLatency.add(valPage.timings.duration);
        trackStatus(valPage);
        check(valPage, { 'GET /validate 200': (r) => r.status === 200 });
        sleep(randBetween(0.8, 2.5));
      }

      const sampleStub = pickRandom(testData.votePayloads);
      const code = pickRandom([sampleStub.qrPayload, sampleStub.stubSerial, 'INVALID-0000']);
      const valRes = http.post(
        `${BASE_URL}/api/cards/validate`,
        JSON.stringify({ code }),
        { headers: { 'Content-Type': 'application/json' } }
      );
      browseLatency.add(valRes.timings.duration);
      trackStatus(valRes);
      check(valRes, {
        'POST /api/cards/validate handled': (r) =>
          r.status === 200 || r.status === 404 || r.status === 400 || r.status === 429,
      });
    });
    sleep(randBetween(1.5, 6.0));
  } else {
    group('visitor_login_page', function () {
      const home = http.get(`${BASE_URL}/`);
      browseLatency.add(home.timings.duration);
      trackStatus(home);
      check(home, { 'GET / 200': (r) => r.status === 200 });

      sleep(randBetween(0.8, 2.5));

      const loginPage = http.get(`${BASE_URL}/login`);
      browseLatency.add(loginPage.timings.duration);
      trackStatus(loginPage);
      check(loginPage, { 'GET /login 200': (r) => r.status === 200 });
    });
    sleep(randBetween(2.0, 6.0));
  }
}

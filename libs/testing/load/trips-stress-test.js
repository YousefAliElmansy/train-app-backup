import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = 'http://localhost:3000/api/catalog/trips/search';
// const TOKEN = 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI1N2E0NzU4NS03NzY3LTQzYzUtOGEyNS00MDI2MmI5YTA3M2EiLCJlbWFpbCI6InlvdXNlZjZAZXhhbXBsZS5jb20iLCJyb2xlIjoidHJhdmVsbGVyIiwianRpIjoiYmE0MmU0ZWQtZjU5My00OTY0LThjNGYtODAxMzEwOGFkMmQ2IiwiaWF0IjoxNzk1MjExMTc2LCJleHAiOjE3OTUyMTIwNzZ9.lZtospPExRRBrTn3T4XLvjy4u2PeU3F4_mbSmetEV_R-Z_RBR09YiFrY17sBDDYIVHI5PnOe443y49A3ztTndx1MtvTaE9gjLG7mJ_yslUfwVY3wynFte47APbyBePTcppHSZqGB5rQIoPkcH1EOXxuspW1dEOXB8m7qwSwdJVbQQvx39fiKzmojWMiZLcIwOkZdAkRAZr5oWXyiA7xfSrF6YZ-3u2PGTdffdIHE6Fqk2iGKoljBD_DFdgMqbkaX6epNXlYqO1PC9Ow-iCVQjZGPk5j5V1utdm8u9gvp5rDAQrSWk2oAi3Y-aOkcE5nDxDFwD3MIdKcUCMm4UgOz0g';

const ROUTES = [
    { origin: 'd6b1a41f-a5f5-45c7-b26d-e05a96e548b0', dest: 'f5bc00ab-cafd-4fb0-98cc-65d4d4c58dff' },
    { origin: 'f5bc00ab-cafd-4fb0-98cc-65d4d4c58dff', dest: 'd6b1a41f-a5f5-45c7-b26d-e05a96e548b0' },
    { origin: 'd6b1a41f-a5f5-45c7-b26d-e05a96e548b0', dest: '73c7afc9-6c78-4fb2-ae11-22aa9598051d' },
    { origin: '73c7afc9-6c78-4fb2-ae11-22aa9598051d', dest: 'd6b1a41f-a5f5-45c7-b26d-e05a96e548b0' },
    { origin: 'd6b1a41f-a5f5-45c7-b26d-e05a96e548b0', dest: '8d45ddab-c766-4769-bea4-ccb9b7743dd0' },
    { origin: 'd6b1a41f-a5f5-45c7-b26d-e05a96e548b0', dest: '8455af6a-9228-489f-b996-69a3001172f2' },
    { origin: 'd6b1a41f-a5f5-45c7-b26d-e05a96e548b0', dest: '45e86244-e9c1-462d-81c1-6c9027ec7272' },
];

const DATES = [
    '2026-11-21',
    '2026-11-22',
    '2026-11-23',
    '2026-11-24',
    '2026-11-25',
    '2026-11-26',
    '2026-11-27',
];

export const options = {
    stages: [
        { duration: '20s', target: 50 },
        { duration: '40s', target: 200 },
        { duration: '40s', target: 500 },
        { duration: '40s', target: 1000 },
        { duration: '20s', target: 0 },
    ],
    thresholds: {
        http_req_duration: ['p(95)<300'],
        http_req_failed: ['rate<0.01'],
    },
};

export default function () {
    const route = ROUTES[Math.floor(Math.random() * ROUTES.length)];
    const date = DATES[Math.floor(Math.random() * DATES.length)];
    const passengers = Math.floor(Math.random() * 3) + 1;

    const url = `${BASE_URL}?originStationId=${route.origin}&destinationStationId=${route.dest}&date=${date}&passengers=${passengers}`;

    const params = {
        headers: {
            // Authorization: `Bearer ${TOKEN}`,
            'Accept-Language': 'ar',
        },
    };

    const res = http.get(url, params);

    if (res.status !== 200 && __ITER === 0) {
        console.log(`Error Status: ${res.status} | Body: ${res.body}`);
    }

    check(res, {
        'status is 200': (r) => r.status === 200,
        'has date_strip in response': (r) => r.body && r.body.includes('date_strip'),
    });

    sleep(0.5);
}
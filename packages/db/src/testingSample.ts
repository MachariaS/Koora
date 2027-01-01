// The sample workbook: its people tabs, for the tests of performance, pay and
// leave (F5), and its hiring tabs, for the hiring cards and reports (K3, F7).
// The company is made up, and names, emails and the columns no test reads are
// left out.
//
// Not exported from the package index: import it as '@koora/db/src/testingSample'
// from test files only.

import type { PrismaClient } from '@prisma/client';
import { importHiringRows, suggestHiringColumns, type HiringKind } from './hiring';

const table = (text: string) => text.trim().split(/;\s*/).map((row) => row.split(','));
const employeeId = (n: string) => `EMP-${n.padStart(4, '0')}`;
const rowId = (prefix: string, i: number) => `${prefix}-${String(i + 1).padStart(4, '0')}`;

// Employee, department, level, employment type, status, start, end, location
const EMPLOYEES = table(`
  1,Marketing,Mid,Full-time,Active,2019-01-20,,Remote;2,Engineering,Junior,Full-time,Active,2019-06-14,,Lagos;
  3,Engineering,Mid,Full-time,Active,2019-06-27,,Nairobi;4,Engineering,Senior,Part-time,Active,2019-07-06,,Nairobi;
  5,Sales,Junior,Intern,Active,2019-09-03,,Kampala;6,Sales,Junior,Contract,Active,2019-10-14,,Kampala;
  7,Marketing,Mid,Contract,Active,2019-10-15,,Nairobi;8,Finance,Junior,Contract,Active,2019-12-23,,Remote;
  9,Sales,Senior,Full-time,Inactive,2020-02-08,2023-12-18,Kisumu;10,Customer Success,Senior,Contract,Active,2020-02-12,,Nairobi;
  11,Customer Success,Mid,Contract,Active,2020-02-20,,Nairobi;12,Marketing,Junior,Intern,Active,2020-03-03,,Mombasa;
  13,Marketing,Senior,Full-time,Inactive,2020-03-17,2023-11-17,Nairobi;14,Sales,Mid,Full-time,Active,2020-03-29,,Nairobi;
  15,Sales,Senior,Full-time,Active,2020-04-09,,Mombasa;16,Operations,Mid,Contract,Active,2020-07-26,,Accra;
  17,Customer Success,Junior,Intern,Inactive,2020-09-08,2023-11-29,Nairobi;18,Marketing,Lead,Full-time,Active,2020-10-23,,Remote;
  19,Finance,Manager,Full-time,Active,2020-10-29,,Accra;20,Customer Success,Junior,Full-time,Active,2020-12-19,,Kampala;
  21,Product,Lead,Full-time,Active,2021-05-23,,Accra;22,Operations,Mid,Part-time,Active,2021-07-27,,Nairobi;
  23,Sales,Lead,Contract,Active,2021-09-01,,Nairobi;24,People,Lead,Part-time,Active,2021-09-02,,Nairobi;
  25,Engineering,Lead,Full-time,Active,2021-09-07,,Nairobi;26,People,Senior,Full-time,Inactive,2021-10-05,2022-11-03,Lagos;
  27,Product,Mid,Full-time,Inactive,2021-11-15,2022-04-14,Remote;28,Sales,Mid,Full-time,Active,2022-01-04,,Remote;
  29,Engineering,Mid,Full-time,Active,2022-02-20,,Lagos;30,Engineering,Mid,Contract,Active,2022-02-23,,Mombasa;
  31,Finance,Senior,Full-time,Active,2022-03-06,,Kampala;32,People,Mid,Full-time,Inactive,2022-05-30,2026-01-01,Remote;
  33,Engineering,Junior,Full-time,Active,2022-07-14,,Kisumu;34,Engineering,Senior,Full-time,Active,2022-07-25,,Nairobi;
  35,Engineering,Senior,Contract,Inactive,2022-09-24,2023-01-18,Nairobi;36,Engineering,Junior,Intern,Active,2022-10-22,,Nairobi;
  37,People,Junior,Full-time,Active,2023-04-08,,Nairobi;38,Customer Success,Senior,Contract,Active,2023-04-12,,Nairobi;
  39,Product,Mid,Full-time,Active,2023-06-15,,London;40,Product,Senior,Part-time,Inactive,2023-07-08,2025-03-07,Nairobi;
  41,Engineering,Mid,Full-time,Active,2023-07-13,,Remote;42,Customer Success,Junior,Full-time,Active,2023-08-20,,Remote;
  43,Sales,Manager,Full-time,Active,2023-12-21,,Accra;44,Engineering,Senior,Full-time,Active,2024-05-06,,Accra;
  45,Operations,Senior,Contract,Inactive,2024-09-07,2026-03-21,Nairobi;46,Product,Junior,Contract,Active,2024-12-13,,Nairobi;
  47,Engineering,Director,Full-time,Active,2025-01-14,,Remote;48,Product,Mid,Full-time,Active,2025-04-01,,London;
  49,Operations,Mid,Full-time,Active,2025-06-02,,Kampala;50,Customer Success,Senior,Full-time,Active,2025-07-26,,Lagos;
  51,Operations,Junior,Full-time,Active,2025-07-28,,Kisumu;52,Finance,Junior,Full-time,Active,2025-09-07,,Nairobi;
  53,Sales,Senior,Full-time,Active,2026-02-03,,Nairobi;54,Marketing,Mid,Full-time,Inactive,2026-04-03,2026-08-17,Lagos;
  55,People,Mid,Contract,Active,2026-04-21,,Mombasa;56,Engineering,Senior,Full-time,Inactive,2026-06-16,2026-08-28,Nairobi;
  57,Engineering,Manager,Full-time,Active,2026-06-16,,Nairobi;58,Finance,Director,Full-time,Inactive,2026-07-15,2026-10-08,Mombasa;
  59,Customer Success,Mid,Full-time,Active,2026-07-27,,London;60,Engineering,Director,Full-time,Active,2026-09-11,,Mombasa
`);

// Employee, cycle, review date, rating
const REVIEWS = table(`
  1,2024 H1,2024-07-30,3;2,2024 H1,2024-07-12,3;3,2024 H1,2024-07-19,4;4,2024 H1,2024-07-25,2;6,2024 H1,2024-07-30,3;7,2024 H1,2024-07-16,3;
  8,2024 H1,2024-07-18,3;10,2024 H1,2024-07-10,4;11,2024 H1,2024-07-11,2;14,2024 H1,2024-07-21,4;15,2024 H1,2024-07-29,5;16,2024 H1,2024-07-26,2;
  18,2024 H1,2024-07-10,3;19,2024 H1,2024-07-23,4;20,2024 H1,2024-07-13,4;21,2024 H1,2024-07-21,4;22,2024 H1,2024-07-28,3;23,2024 H1,2024-07-16,3;
  24,2024 H1,2024-07-28,3;25,2024 H1,2024-07-19,2;28,2024 H1,2024-07-16,3;29,2024 H1,2024-07-19,3;30,2024 H1,2024-07-10,3;31,2024 H1,2024-07-21,1;
  32,2024 H1,2024-07-15,2;33,2024 H1,2024-07-25,3;34,2024 H1,2024-07-26,2;37,2024 H1,2024-07-18,2;38,2024 H1,2024-07-16,3;39,2024 H1,2024-07-17,3;
  40,2024 H1,2024-07-30,2;41,2024 H1,2024-07-12,3;42,2024 H1,2024-07-27,1;43,2024 H1,2024-07-13,4;1,2024 H2,2025-01-22,2;2,2024 H2,2025-01-22,2;
  3,2024 H2,2025-01-23,4;4,2024 H2,2025-01-30,2;6,2024 H2,2025-01-18,4;7,2024 H2,2025-01-23,3;8,2024 H2,2025-01-22,4;10,2024 H2,2025-01-30,2;
  11,2024 H2,2025-01-27,3;14,2024 H2,2025-01-29,4;15,2024 H2,2025-01-30,4;16,2024 H2,2025-01-11,2;18,2024 H2,2025-01-14,3;19,2024 H2,2025-01-24,4;
  20,2024 H2,2025-01-15,2;21,2024 H2,2025-01-24,2;22,2024 H2,2025-01-28,2;23,2024 H2,2025-01-17,4;24,2024 H2,2025-01-17,4;25,2024 H2,2025-01-26,4;
  28,2024 H2,2025-01-29,3;29,2024 H2,2025-01-14,4;30,2024 H2,2025-01-20,3;31,2024 H2,2025-01-29,1;32,2024 H2,2025-01-20,3;33,2024 H2,2025-01-16,3;
  34,2024 H2,2025-01-13,3;37,2024 H2,2025-01-15,5;38,2024 H2,2025-01-22,3;39,2024 H2,2025-01-14,3;40,2024 H2,2025-01-19,4;41,2024 H2,2025-01-23,3;
  42,2024 H2,2025-01-13,3;43,2024 H2,2025-01-18,4;44,2024 H2,2025-01-11,4;45,2024 H2,2025-01-10,4;1,2025 H1,2025-07-17,2;2,2025 H1,2025-07-26,4;
  3,2025 H1,2025-07-10,4;4,2025 H1,2025-07-14,3;6,2025 H1,2025-07-10,3;7,2025 H1,2025-07-17,4;8,2025 H1,2025-07-28,4;10,2025 H1,2025-07-28,3;
  11,2025 H1,2025-07-17,3;14,2025 H1,2025-07-30,2;15,2025 H1,2025-07-28,5;16,2025 H1,2025-07-17,2;18,2025 H1,2025-07-24,3;19,2025 H1,2025-07-23,3;
  20,2025 H1,2025-07-13,3;21,2025 H1,2025-07-23,5;22,2025 H1,2025-07-30,3;23,2025 H1,2025-07-15,4;24,2025 H1,2025-07-24,3;25,2025 H1,2025-07-10,4;
  28,2025 H1,2025-07-15,2;29,2025 H1,2025-07-30,2;30,2025 H1,2025-07-25,3;31,2025 H1,2025-07-13,4;32,2025 H1,2025-07-15,4;33,2025 H1,2025-07-16,3;
  34,2025 H1,2025-07-28,3;37,2025 H1,2025-07-24,3;38,2025 H1,2025-07-26,2;39,2025 H1,2025-07-10,3;41,2025 H1,2025-07-26,2;42,2025 H1,2025-07-20,2;
  43,2025 H1,2025-07-16,2;44,2025 H1,2025-07-15,5;45,2025 H1,2025-07-13,2;46,2025 H1,2025-07-29,4;47,2025 H1,2025-07-18,3;48,2025 H1,2025-07-22,3;
  1,2025 H2,2026-01-23,3;2,2025 H2,2026-01-23,3;3,2025 H2,2026-01-28,2;4,2025 H2,2026-01-18,2;6,2025 H2,2026-01-22,4;7,2025 H2,2026-01-26,3;
  8,2025 H2,2026-01-22,5;10,2025 H2,2026-01-24,3;11,2025 H2,2026-01-12,3;14,2025 H2,2026-01-30,3;15,2025 H2,2026-01-17,4;16,2025 H2,2026-01-14,4;
  18,2025 H2,2026-01-23,3;19,2025 H2,2026-01-24,5;20,2025 H2,2026-01-30,4;21,2025 H2,2026-01-14,4;22,2025 H2,2026-01-17,3;23,2025 H2,2026-01-18,2;
  24,2025 H2,2026-01-23,3;25,2025 H2,2026-01-15,2;28,2025 H2,2026-01-18,2;29,2025 H2,2026-01-21,3;30,2025 H2,2026-01-25,3;31,2025 H2,2026-01-25,4;
  32,2025 H2,2026-01-21,2;33,2025 H2,2026-01-14,3;34,2025 H2,2026-01-11,5;37,2025 H2,2026-01-12,2;38,2025 H2,2026-01-14,4;39,2025 H2,2026-01-26,1;
  41,2025 H2,2026-01-10,4;42,2025 H2,2026-01-10,2;43,2025 H2,2026-01-19,4;44,2025 H2,2026-01-18,4;45,2025 H2,2026-01-17,2;46,2025 H2,2026-01-15,2;
  47,2025 H2,2026-01-14,3;48,2025 H2,2026-01-16,2;49,2025 H2,2026-01-15,4;50,2025 H2,2026-01-29,2;51,2025 H2,2026-01-12,4;52,2025 H2,2026-01-27,2;
  1,2026 H1,2026-07-16,3;2,2026 H1,2026-07-25,2;3,2026 H1,2026-07-24,3;4,2026 H1,2026-07-13,2;6,2026 H1,2026-07-17,2;7,2026 H1,2026-07-14,3;
  8,2026 H1,2026-07-25,2;10,2026 H1,2026-07-24,3;11,2026 H1,2026-07-17,4;14,2026 H1,2026-07-25,2;15,2026 H1,2026-07-10,4;16,2026 H1,2026-07-15,4;
  18,2026 H1,2026-07-28,4;19,2026 H1,2026-07-25,3;20,2026 H1,2026-07-21,2;21,2026 H1,2026-07-23,2;22,2026 H1,2026-07-12,1;23,2026 H1,2026-07-15,4;
  24,2026 H1,2026-07-10,2;25,2026 H1,2026-07-10,3;28,2026 H1,2026-07-20,2;29,2026 H1,2026-07-13,2;30,2026 H1,2026-07-14,2;31,2026 H1,2026-07-11,4;
  33,2026 H1,2026-07-14,3;34,2026 H1,2026-07-20,4;37,2026 H1,2026-07-20,4;38,2026 H1,2026-07-25,4;39,2026 H1,2026-07-16,3;41,2026 H1,2026-07-19,2;
  42,2026 H1,2026-07-27,2;43,2026 H1,2026-07-11,4;44,2026 H1,2026-07-25,4;46,2026 H1,2026-07-22,2;47,2026 H1,2026-07-26,2;48,2026 H1,2026-07-21,5;
  49,2026 H1,2026-07-13,4;50,2026 H1,2026-07-20,3;51,2026 H1,2026-07-14,3;52,2026 H1,2026-07-28,4;53,2026 H1,2026-07-11,3
`);

// Employee, effective date, amount, currency. Every row is paid monthly.
const PAY = table(`
  1,2019-01-20,1060,USD;1,2020-01-01,1110,USD;1,2021-01-01,1160,USD;1,2022-01-01,1220,USD;1,2023-01-01,1310,USD;1,2024-01-01,1370,USD;
  1,2025-01-01,1470,USD;1,2026-01-01,1550,USD;2,2019-06-14,818000,NGN;2,2020-01-01,878000,NGN;2,2021-01-01,933000,NGN;2,2022-01-01,1004000,NGN;
  2,2023-01-01,1088000,NGN;2,2024-01-01,1151000,NGN;2,2025-01-01,1251000,NGN;2,2026-01-01,1323000,NGN;3,2019-06-27,133000,KES;3,2020-01-01,141000,KES;
  3,2021-01-01,149000,KES;3,2022-01-01,157000,KES;3,2023-01-01,169000,KES;3,2024-01-01,179000,KES;3,2025-01-01,194000,KES;3,2026-01-01,207000,KES;
  4,2019-07-06,107000,KES;4,2020-01-01,114000,KES;4,2021-01-01,120000,KES;4,2022-01-01,126000,KES;4,2023-01-01,133000,KES;4,2024-01-01,142000,KES;
  4,2025-01-01,153000,KES;4,2026-01-01,167000,KES;5,2019-09-03,1001000,UGX;6,2019-10-14,2247000,UGX;6,2020-01-01,2363000,UGX;6,2021-01-01,2467000,UGX;
  6,2022-01-01,2585000,UGX;6,2023-01-01,2773000,UGX;6,2024-01-01,2886000,UGX;6,2025-01-01,3121000,UGX;6,2026-01-01,3275000,UGX;7,2019-10-15,143000,KES;
  7,2020-01-01,150000,KES;7,2021-01-01,160000,KES;7,2022-01-01,171000,KES;7,2023-01-01,181000,KES;7,2024-01-01,189000,KES;7,2025-01-01,205000,KES;
  7,2026-01-01,222000,KES;8,2019-12-23,640,USD;8,2020-01-01,690,USD;8,2021-01-01,730,USD;8,2022-01-01,790,USD;8,2023-01-01,860,USD;8,2024-01-01,930,USD;
  8,2025-01-01,990,USD;8,2026-01-01,1050,USD;9,2020-02-08,127000,KES;9,2021-01-01,135000,KES;9,2022-01-01,144000,KES;9,2022-02-04,215000,KES;
  9,2023-01-01,234000,KES;10,2020-02-12,261000,KES;10,2021-01-01,273000,KES;10,2022-01-01,292000,KES;10,2023-01-01,306000,KES;10,2024-01-01,326000,KES;
  10,2025-01-01,348000,KES;10,2026-01-01,379000,KES;11,2020-02-20,153000,KES;11,2021-01-01,160000,KES;11,2022-01-01,168000,KES;11,2023-01-01,177000,KES;
  11,2024-01-01,190000,KES;11,2025-01-01,207000,KES;11,2026-01-01,221000,KES;12,2020-03-03,35000,KES;13,2020-03-17,120000,KES;13,2021-01-01,128000,KES;
  13,2022-01-01,139000,KES;13,2022-01-19,220000,KES;13,2023-01-01,233000,KES;14,2020-03-29,121000,KES;14,2021-01-01,130000,KES;14,2022-01-01,140000,KES;
  14,2023-01-01,149000,KES;14,2024-01-01,160000,KES;14,2025-01-01,171000,KES;14,2026-01-01,179000,KES;15,2020-04-09,142000,KES;15,2021-01-01,150000,KES;
  15,2022-01-01,161000,KES;15,2023-01-01,175000,KES;15,2023-09-01,226000,KES;15,2024-01-01,238000,KES;15,2025-01-01,255000,KES;15,2026-01-01,266000,KES;
  16,2020-07-26,15020,GHS;16,2021-01-01,16010,GHS;16,2022-01-01,17380,GHS;16,2023-01-01,18390,GHS;16,2024-01-01,19330,GHS;16,2025-01-01,20620,GHS;
  16,2026-01-01,21970,GHS;17,2020-09-08,35000,KES;18,2020-10-23,1020,USD;18,2021-01-01,1100,USD;18,2022-01-01,1190,USD;18,2022-11-07,1660,USD;
  18,2023-01-01,1740,USD;18,2024-01-01,1850,USD;18,2025-01-01,2000,USD;18,2025-01-06,2380,USD;18,2026-01-01,2530,USD;19,2020-10-29,22620,GHS;
  19,2021-01-01,24640,GHS;19,2022-01-01,26600,GHS;19,2022-10-15,30590,GHS;19,2023-01-01,32110,GHS;19,2024-01-01,34370,GHS;19,2024-11-07,40970,GHS;
  19,2025-01-01,44270,GHS;19,2026-01-01,47640,GHS;20,2020-12-19,1942000,UGX;20,2021-01-01,2114000,UGX;20,2022-01-01,2207000,UGX;
  20,2023-01-01,2307000,UGX;20,2024-01-01,2453000,UGX;20,2025-01-01,2593000,UGX;20,2026-01-01,2759000,UGX;21,2021-05-23,13410,GHS;
  21,2022-01-01,14350,GHS;21,2023-01-01,14930,GHS;21,2023-04-27,21460,GHS;21,2024-01-01,22690,GHS;21,2025-01-01,24330,GHS;21,2025-02-22,30610,GHS;
  21,2026-01-01,32020,GHS;22,2021-07-27,64000,KES;22,2022-01-01,68000,KES;22,2023-01-01,72000,KES;22,2024-01-01,78000,KES;22,2025-01-01,83000,KES;
  22,2026-01-01,89000,KES;23,2021-09-01,348000,KES;23,2022-01-01,379000,KES;23,2023-01-01,407000,KES;23,2024-01-01,433000,KES;23,2025-01-01,466000,KES;
  23,2026-01-01,487000,KES;24,2021-09-02,154000,KES;24,2022-01-01,168000,KES;24,2023-01-01,174000,KES;24,2024-01-01,187000,KES;24,2025-01-01,198000,KES;
  24,2026-01-01,213000,KES;25,2021-09-07,133000,KES;25,2022-01-01,142000,KES;25,2023-01-01,151000,KES;25,2023-05-24,229000,KES;25,2024-01-01,240000,KES;
  25,2025-01-01,256000,KES;25,2025-03-19,304000,KES;25,2026-01-01,328000,KES;26,2021-10-05,2765000,NGN;26,2022-01-01,2890000,NGN;27,2021-11-15,1050,USD;
  27,2022-01-01,1100,USD;28,2022-01-04,1100,USD;28,2023-01-01,1150,USD;28,2024-01-01,1250,USD;28,2025-01-01,1300,USD;28,2026-01-01,1370,USD;
  29,2022-02-20,1495000,NGN;29,2023-01-01,1612000,NGN;29,2024-01-01,1703000,NGN;29,2025-01-01,1818000,NGN;29,2026-01-01,1966000,NGN;
  30,2022-02-23,136000,KES;30,2023-01-01,147000,KES;30,2024-01-01,159000,KES;30,2025-01-01,171000,KES;30,2026-01-01,185000,KES;31,2022-03-06,3730000,UGX;
  31,2023-01-01,4034000,UGX;31,2024-01-01,4372000,UGX;31,2024-07-07,6121000,UGX;31,2025-01-01,6412000,UGX;31,2026-01-01,6832000,UGX;
  32,2022-05-30,1080,USD;32,2023-01-01,1160,USD;32,2024-01-01,1240,USD;32,2025-01-01,1340,USD;32,2026-01-01,1400,USD;33,2022-07-14,65000,KES;
  33,2023-01-01,70000,KES;33,2024-01-01,73000,KES;33,2025-01-01,76000,KES;33,2026-01-01,82000,KES;34,2022-07-25,131000,KES;34,2023-01-01,139000,KES;
  34,2024-01-01,150000,KES;34,2024-10-28,228000,KES;34,2025-01-01,238000,KES;34,2026-01-01,249000,KES;35,2022-09-24,240000,KES;35,2023-01-01,251000,KES;
  36,2022-10-22,35000,KES;37,2023-04-08,63000,KES;37,2024-01-01,69000,KES;37,2025-01-01,72000,KES;37,2026-01-01,76000,KES;38,2023-04-12,290000,KES;
  38,2024-01-01,310000,KES;38,2025-01-01,325000,KES;38,2026-01-01,343000,KES;39,2023-06-15,790,GBP;39,2024-01-01,860,GBP;39,2025-01-01,910,GBP;
  39,2026-01-01,960,GBP;40,2023-07-08,116000,KES;40,2024-01-01,125000,KES;40,2025-01-01,136000,KES;41,2023-07-13,1090,USD;41,2024-01-01,1180,USD;
  41,2025-01-01,1240,USD;41,2026-01-01,1310,USD;42,2023-08-20,530,USD;42,2024-01-01,560,USD;42,2025-01-01,590,USD;42,2026-01-01,640,USD;
  43,2023-12-21,30580,GHS;43,2024-01-01,32120,GHS;43,2025-01-01,33890,GHS;43,2025-07-03,40200,GHS;43,2026-01-01,43370,GHS;44,2024-05-06,13290,GHS;
  44,2025-01-01,14250,GHS;44,2025-07-24,20520,GHS;44,2026-01-01,21600,GHS;45,2024-09-07,245000,KES;45,2025-01-01,261000,KES;45,2026-01-01,281000,KES;
  46,2024-12-13,74000,KES;46,2025-01-01,80000,KES;46,2026-01-01,84000,KES;47,2025-01-14,6210,USD;47,2026-01-01,6530,USD;48,2025-04-01,830,GBP;
  48,2026-01-01,900,GBP;49,2025-06-02,3646000,UGX;49,2026-01-01,3869000,UGX;50,2025-07-26,2569000,NGN;50,2026-01-01,2684000,NGN;51,2025-07-28,68000,KES;
  51,2026-01-01,72000,KES;52,2025-09-07,69000,KES;52,2026-01-01,75000,KES;53,2026-02-03,225000,KES;54,2026-04-03,1500000,NGN;55,2026-04-21,143000,KES;
  56,2026-06-16,251000,KES;57,2026-06-16,424000,KES;58,2026-07-15,845000,KES;59,2026-07-27,750,GBP;60,2026-09-11,839000,KES
`);

// Employee, leave type, start, end, days, status
const LEAVE = table(`
  28,Annual,2025-01-07,2025-01-14,6,Approved;40,Annual,2025-01-14,2025-01-20,5,Approved;4,Annual,2025-01-20,2025-01-21,2,Approved;
  41,Annual,2025-01-20,2025-01-30,9,Approved;30,Study,2025-01-27,2025-01-30,4,Approved;40,Annual,2025-01-27,2025-02-07,10,Approved;
  22,Sick,2025-02-03,2025-02-05,3,Approved;23,Sick,2025-02-10,2025-02-13,4,Rejected;7,Annual,2025-02-12,2025-02-14,3,Approved;
  10,Sick,2025-02-12,2025-02-13,2,Approved;32,Sick,2025-02-14,2025-02-16,1,Rejected;6,Sick,2025-02-17,2025-02-19,3,Approved;
  40,Sick,2025-02-17,2025-02-17,1,Approved;19,Sick,2025-02-20,2025-02-23,2,Approved;40,Annual,2025-02-20,2025-02-25,4,Approved;
  5,Annual,2025-02-25,2025-03-08,9,Approved;5,Annual,2025-02-26,2025-03-09,8,Approved;14,Sick,2025-03-04,2025-03-05,2,Approved;
  32,Annual,2025-03-05,2025-03-10,4,Approved;18,Compassionate,2025-03-10,2025-03-13,4,Approved;11,Compassionate,2025-03-18,2025-03-22,4,Approved;
  41,Annual,2025-04-04,2025-04-06,1,Approved;47,Annual,2025-04-07,2025-04-10,4,Approved;38,Annual,2025-04-15,2025-04-19,4,Rejected;
  4,Annual,2025-04-21,2025-04-25,5,Approved;33,Sick,2025-04-21,2025-04-21,1,Approved;2,Annual,2025-05-05,2025-05-15,9,Approved;
  34,Study,2025-05-16,2025-05-21,4,Approved;21,Annual,2025-05-23,2025-05-31,6,Approved;23,Study,2025-06-05,2025-06-08,2,Approved;
  48,Study,2025-06-09,2025-06-12,4,Approved;42,Sick,2025-06-25,2025-06-25,1,Approved;32,Annual,2025-07-07,2025-07-13,5,Approved;
  31,Sick,2025-07-09,2025-07-10,2,Approved;37,Annual,2025-07-10,2025-07-15,4,Approved;25,Study,2025-07-18,2025-07-20,1,Approved;
  48,Sick,2025-07-22,2025-07-22,1,Approved;14,Annual,2025-07-24,2025-08-01,7,Approved;28,Sick,2025-07-25,2025-07-25,1,Approved;
  3,Compassionate,2025-07-28,2025-07-29,2,Approved;41,Study,2025-07-28,2025-08-02,5,Approved;32,Annual,2025-08-15,2025-08-26,8,Approved;
  45,Sick,2025-08-22,2025-08-22,1,Approved;24,Annual,2025-08-29,2025-09-04,5,Approved;21,Annual,2025-09-02,2025-09-05,4,Approved;
  22,Annual,2025-09-12,2025-09-21,6,Approved;51,Sick,2025-09-15,2025-09-16,2,Approved;7,Maternity,2025-09-25,2025-12-23,64,Approved;
  30,Paternity,2025-09-27,2025-10-10,10,Approved;49,Annual,2025-09-29,2025-10-05,5,Approved;33,Annual,2025-10-10,2025-10-20,7,Approved;
  2,Annual,2025-10-13,2025-10-22,8,Approved;21,Annual,2025-10-13,2025-10-18,5,Approved;37,Annual,2025-10-14,2025-10-25,9,Approved;
  38,Compassionate,2025-10-28,2025-10-31,4,Approved;24,Annual,2025-11-05,2025-11-09,3,Approved;5,Paternity,2025-11-08,2025-11-21,10,Approved;
  4,Sick,2025-11-12,2025-11-15,3,Approved;49,Annual,2025-11-14,2025-11-15,1,Approved;34,Annual,2025-11-24,2025-11-29,5,Approved;
  6,Annual,2025-12-03,2025-12-11,7,Approved;51,Sick,2025-12-10,2025-12-13,3,Approved;51,Sick,2025-12-24,2025-12-26,3,Approved;
  48,Annual,2025-12-26,2025-12-31,4,Approved;6,Annual,2026-01-01,2026-01-05,3,Approved;48,Sick,2026-01-07,2026-01-08,2,Approved;
  33,Annual,2026-01-20,2026-01-27,6,Rejected;12,Sick,2026-01-27,2026-01-28,2,Approved;42,Annual,2026-01-28,2026-02-06,8,Approved;
  8,Annual,2026-02-03,2026-02-07,4,Approved;22,Sick,2026-02-05,2026-02-08,2,Approved;16,Compassionate,2026-02-09,2026-02-13,5,Rejected;
  37,Annual,2026-02-10,2026-02-20,9,Approved;18,Annual,2026-02-12,2026-02-18,5,Approved;46,Annual,2026-02-16,2026-02-26,9,Approved;
  43,Annual,2026-02-19,2026-03-01,7,Approved;21,Sick,2026-03-02,2026-03-02,1,Approved;29,Study,2026-03-04,2026-03-09,4,Approved;
  41,Annual,2026-03-04,2026-03-09,4,Approved;1,Annual,2026-03-09,2026-03-10,2,Approved;51,Annual,2026-03-11,2026-03-16,4,Approved;
  34,Annual,2026-03-13,2026-03-14,1,Approved;19,Study,2026-03-16,2026-03-20,5,Approved;53,Annual,2026-03-24,2026-03-25,2,Approved;
  54,Sick,2026-04-17,2026-04-20,2,Approved;20,Study,2026-05-11,2026-05-15,5,Approved;54,Annual,2026-05-15,2026-05-21,5,Approved;
  46,Annual,2026-05-18,2026-05-21,4,Approved;28,Annual,2026-05-20,2026-05-24,3,Rejected;36,Annual,2026-05-26,2026-05-28,3,Approved;
  3,Sick,2026-05-28,2026-05-29,2,Approved;20,Annual,2026-05-28,2026-05-31,2,Approved;15,Compassionate,2026-06-03,2026-06-07,3,Approved;
  39,Annual,2026-06-09,2026-06-19,9,Approved;44,Sick,2026-06-15,2026-06-16,2,Approved;23,Sick,2026-06-22,2026-06-22,1,Approved;
  47,Annual,2026-06-22,2026-06-28,5,Approved;3,Study,2026-06-24,2026-06-26,3,Approved;56,Annual,2026-06-29,2026-07-08,8,Approved;
  55,Annual,2026-07-13,2026-07-14,2,Approved;57,Annual,2026-07-13,2026-07-24,10,Approved;20,Annual,2026-07-20,2026-07-23,4,Approved;
  42,Annual,2026-07-20,2026-07-23,4,Approved;58,Sick,2026-07-27,2026-07-29,3,Approved;44,Annual,2026-07-30,2026-08-02,2,Approved;
  59,Annual,2026-08-03,2026-08-06,4,Rejected;59,Annual,2026-08-04,2026-08-14,9,Rejected;42,Compassionate,2026-08-17,2026-08-18,2,Approved;
  16,Study,2026-08-19,2026-08-21,3,Approved;57,Sick,2026-08-24,2026-08-26,3,Approved;58,Annual,2026-08-25,2026-08-30,4,Approved;
  12,Compassionate,2026-09-07,2026-09-09,3,Approved;33,Annual,2026-09-14,2026-09-15,2,Approved;58,Annual,2026-09-14,2026-09-24,9,Approved;
  43,Annual,2026-09-15,2026-09-16,2,Approved;58,Annual,2026-09-28,2026-09-29,2,Approved;11,Study,2026-10-05,2026-10-07,3,Approved;
  23,Annual,2026-10-05,2026-10-15,9,Approved;16,Sick,2026-10-09,2026-10-11,1,Approved;2,Sick,2026-10-12,2026-10-12,1,Approved;
  18,Sick,2026-10-13,2026-10-13,1,Approved;8,Sick,2026-10-21,2026-10-22,2,Approved;6,Annual,2026-11-03,2026-11-05,3,Approved;
  46,Sick,2026-11-06,2026-11-07,1,Approved;37,Annual,2026-11-23,2026-11-26,4,Approved;57,Sick,2026-11-23,2026-11-25,3,Rejected;
  53,Annual,2026-12-21,2026-12-26,5,Pending;57,Compassionate,2026-12-23,2026-12-27,3,Pending;14,Study,2026-12-28,2027-01-01,5,Pending;
  31,Annual,2026-12-31,2027-01-01,2,Pending;16,Annual,2027-01-15,2027-01-23,6,Approved;50,Sick,2027-01-25,2027-01-28,4,Pending;
  60,Sick,2027-01-25,2027-01-25,1,Pending;20,Annual,2027-01-27,2027-02-02,5,Pending;11,Annual,2027-02-08,2027-02-13,5,Pending;
  8,Sick,2027-02-10,2027-02-13,3,Pending;34,Sick,2027-02-10,2027-02-10,1,Approved;18,Study,2027-02-15,2027-02-20,5,Pending;
  28,Sick,2027-02-18,2027-02-21,2,Pending;52,Annual,2027-02-24,2027-02-25,2,Pending
`);

/** The tabs as the sheet has them, with its own headers. */
export const SAMPLE_TABS = {
  Employees: [
    ['Employee ID', 'Full Name', 'Department', 'Level', 'Employment Type', 'Status', 'Start Date', 'End Date', 'Location'],
    ...EMPLOYEES.map(([n, ...rest]) => [employeeId(n!), `Person ${n}`, ...rest]),
  ],
  'Performance Reviews': [
    ['Review ID', 'Employee ID', 'Cycle', 'Review Date', 'Rating'],
    ...REVIEWS.map(([n, ...rest], i) => [rowId('REV', i), employeeId(n!), ...rest]),
  ],
  Compensation: [
    ['Comp ID', 'Employee ID', 'Effective Date', 'Amount', 'Currency', 'Frequency'],
    ...PAY.map(([n, ...rest], i) => [rowId('CMP', i), employeeId(n!), ...rest, 'Monthly']),
  ],
  'Time Off': [
    ['Request ID', 'Employee ID', 'Leave Type', 'Start Date', 'End Date', 'Days', 'Status'],
    ...LEAVE.map(([n, ...rest], i) => [rowId('LV', i), employeeId(n!), ...rest]),
  ],
} satisfies Record<string, string[][]>;

const date = (text: string | undefined) => (text ? new Date(`${text}T00:00:00.000Z`) : null);

const DATASETS = [
  { key: 'ds_performance_reviews', name: 'Performance reviews', tab: 'Performance Reviews', numbers: ['Rating'] },
  { key: 'ds_compensation', name: 'Compensation', tab: 'Compensation', numbers: ['Amount'] },
  { key: 'ds_time_off', name: 'Time off', tab: 'Time Off', numbers: ['Days'] },
] as const;

/** Saves the sample as an import leaves it. Each dataset is joined to the employees unless `links` is false. */
export async function seedPeopleSample(prisma: PrismaClient, organisationId: string, { links = true } = {}): Promise<void> {
  await prisma.employee.createMany({
    data: EMPLOYEES.map(([n, department, level, , status, start, end, location]) => ({
      organisationId,
      externalId: employeeId(n!),
      fullName: `Person ${n}`,
      department,
      level,
      status: status === 'Active' ? ('ACTIVE' as const) : ('INACTIVE' as const),
      startDate: date(start),
      endDate: date(end),
      location,
    })),
  });
  for (const { key, name, tab, numbers } of DATASETS) {
    const [header, ...rows] = SAMPLE_TABS[tab];
    const columns = header!.map((label) => ({
      key: label.toLowerCase().replace(/ /g, '_'),
      label,
      type: (numbers as readonly string[]).includes(label) ? 'number' : / Date$/.test(label) ? 'date' : 'string',
    }));
    const dataset = await prisma.dataset.create({ data: { organisationId, key, name } });
    await prisma.fieldDefinition.createMany({ data: columns.map((c) => ({ organisationId, entity: key, ...c })) });
    await prisma.datasetRow.createMany({
      data: rows.map((row) => ({
        organisationId,
        datasetId: dataset.id,
        attributes: Object.fromEntries(
          columns.flatMap((c, i) => {
            const text = row[i];
            return text ? [[c.key, c.type === 'number' ? Number(text) : c.type === 'date' ? date(text)!.toISOString() : text]] : [];
          }),
        ),
      })),
    });
    if (links) await prisma.datasetLink.create({ data: { organisationId, fromField: `${key}.attr.employee_id`, toField: 'employee.externalId' } });
  }
}

// ── Hiring ───────────────────────────────────────────────────────────────────
// IDs, job titles, dates, stages and statuses only.

export const SAMPLE_JOBS: string[][] = [
  ['Job ID', 'Job Title', 'Department', 'Headcount', 'Status', 'Opened Date', 'Closed Date'],
  ['JOB-001', 'Engineering Manager', 'Engineering', '1', 'Filled', '2024-10-10', '2024-12-19'],
  ['JOB-002', 'Product Designer', 'Product', '1', 'Filled', '2024-12-18', '2025-02-24'],
  ['JOB-003', 'Operations Analyst', 'Operations', '1', 'Filled', '2025-03-22', '2025-05-02'],
  ['JOB-004', 'Customer Success Manager', 'Customer Success', '1', 'Filled', '2025-06-02', '2025-07-09'],
  ['JOB-005', 'Office Administrator', 'Operations', '1', 'Filled', '2025-05-20', '2025-07-07'],
  ['JOB-006', 'Financial Analyst', 'Finance', '1', 'Filled', '2025-06-16', '2025-08-08'],
  ['JOB-007', 'Account Executive', 'Sales', '1', 'Filled', '2025-11-17', '2026-01-12'],
  ['JOB-008', 'Marketing Specialist', 'Marketing', '1', 'Filled', '2026-01-09', '2026-03-19'],
  ['JOB-009', 'People Operations Specialist', 'People', '1', 'Filled', '2026-02-15', '2026-04-01'],
  ['JOB-010', 'Software Engineer', 'Engineering', '1', 'Filled', '2026-04-27', '2026-06-02'],
  ['JOB-011', 'Engineering Manager', 'Engineering', '1', 'Filled', '2026-04-02', '2026-05-13'],
  ['JOB-012', 'Finance Manager', 'Finance', '1', 'Filled', '2026-05-04', '2026-06-27'],
  ['JOB-013', 'Support Specialist', 'Customer Success', '1', 'Filled', '2026-05-21', '2026-07-13'],
  ['JOB-014', 'Engineering Manager', 'Engineering', '1', 'Filled', '2026-06-20', '2026-08-01'],
  ['JOB-015', 'Customer Success Specialist', 'Customer Success', '3', 'Open', '2026-10-05', ''],
  ['JOB-016', 'Backend Engineer', 'Engineering', '1', 'Open', '2026-09-14', ''],
  ['JOB-017', 'Data Analyst', 'Finance', '1', 'Open', '2026-11-02', ''],
  ['JOB-018', 'Sales Development Rep', 'Sales', '2', 'Open', '2026-11-16', ''],
  ['JOB-019', 'Product Designer', 'Product', '1', 'Open', '2026-10-20', ''],
  ['JOB-020', 'Marketing Intern', 'Marketing', '1', 'Open', '2026-12-01', ''],
  ['JOB-021', 'Finance Manager', 'Finance', '1', 'On hold', '2026-08-10', ''],
  ['JOB-022', 'QA Engineer', 'Engineering', '1', 'Cancelled', '2026-06-01', '2026-07-20'],
];

export const SAMPLE_OFFERS: string[][] = [
  ['Offer ID', 'Application ID', 'Job ID', 'Candidate ID', 'Sent Date', 'Status', 'Response Date'],
  ['OFF-001', 'APP-0054', 'JOB-001', 'CAN-0045', '2024-12-07', 'Accepted', '2024-12-19'],
  ['OFF-002', 'APP-0091', 'JOB-002', 'CAN-0080', '2025-01-16', 'Declined', '2025-01-20'],
  ['OFF-003', 'APP-0103', 'JOB-002', 'CAN-0091', '2025-02-12', 'Accepted', '2025-02-24'],
  ['OFF-004', 'APP-0137', 'JOB-003', 'CAN-0121', '2025-04-16', 'Declined', '2025-04-20'],
  ['OFF-005', 'APP-0156', 'JOB-003', 'CAN-0139', '2025-04-24', 'Accepted', '2025-05-02'],
  ['OFF-006', 'APP-0214', 'JOB-005', 'CAN-0194', '2025-06-05', 'Declined', '2025-06-10'],
  ['OFF-007', 'APP-0262', 'JOB-005', 'CAN-0238', '2025-06-25', 'Accepted', '2025-07-07'],
  ['OFF-008', 'APP-0208', 'JOB-004', 'CAN-0188', '2025-07-01', 'Accepted', '2025-07-09'],
  ['OFF-009', 'APP-0263', 'JOB-006', 'CAN-0239', '2025-07-30', 'Declined', '2025-08-06'],
  ['OFF-010', 'APP-0294', 'JOB-006', 'CAN-0268', '2025-07-31', 'Accepted', '2025-08-08'],
  ['OFF-011', 'APP-0302', 'JOB-007', 'CAN-0273', '2025-12-12', 'Expired', ''],
  ['OFF-012', 'APP-0329', 'JOB-007', 'CAN-0298', '2026-01-01', 'Accepted', '2026-01-12'],
  ['OFF-013', 'APP-0334', 'JOB-008', 'CAN-0303', '2026-02-20', 'Declined', '2026-02-24'],
  ['OFF-014', 'APP-0361', 'JOB-008', 'CAN-0330', '2026-03-08', 'Accepted', '2026-03-19'],
  ['OFF-015', 'APP-0398', 'JOB-009', 'CAN-0365', '2026-03-25', 'Accepted', '2026-04-01'],
  ['OFF-016', 'APP-0385', 'JOB-009', 'CAN-0353', '2026-03-27', 'Expired', ''],
  ['OFF-017', 'APP-0470', 'JOB-011', 'CAN-0432', '2026-05-07', 'Accepted', '2026-05-13'],
  ['OFF-018', 'APP-0429', 'JOB-011', 'CAN-0394', '2026-05-09', 'Expired', ''],
  ['OFF-019', 'APP-0427', 'JOB-010', 'CAN-0392', '2026-05-27', 'Accepted', '2026-06-02'],
  ['OFF-020', 'APP-0505', 'JOB-012', 'CAN-0466', '2026-06-18', 'Accepted', '2026-06-27'],
  ['OFF-021', 'APP-0516', 'JOB-013', 'CAN-0477', '2026-06-30', 'Declined', '2026-07-05'],
  ['OFF-022', 'APP-0541', 'JOB-013', 'CAN-0501', '2026-06-30', 'Accepted', '2026-07-13'],
  ['OFF-023', 'APP-0570', 'JOB-014', 'CAN-0529', '2026-07-25', 'Accepted', '2026-08-01'],
  ['OFF-024', 'APP-0654', 'JOB-016', 'CAN-0605', '2026-10-13', 'Expired', ''],
  ['OFF-025', 'APP-0586', 'JOB-015', 'CAN-0544', '2026-10-22', 'Expired', ''],
];

// Application, job, applied in 2026, stage, status: every application for the
// open jobs that is still active, and every one made from 30 November on.
const RECENT_APPLICATIONS = table(`
  675,17,11-02,Applied,Rejected;676,17,11-13,Applied,Rejected;677,17,11-02,Applied,Rejected;678,17,11-26,Screen,Active;679,17,11-12,Applied,Withdrawn;
  680,17,11-04,Applied,Rejected;681,17,11-14,Applied,Rejected;682,17,11-06,Assessment,Rejected;683,17,11-28,Assessment,Active;684,17,11-12,Applied,Rejected;
  685,17,11-11,Applied,Rejected;686,17,11-20,Applied,Rejected;687,17,11-17,Applied,Rejected;688,17,11-23,Screen,Withdrawn;689,17,11-30,Applied,Rejected;
  690,17,11-30,Applied,Rejected;691,17,11-15,Applied,Rejected;692,17,11-17,Applied,Rejected;693,17,11-09,Applied,Rejected;694,17,11-22,Applied,Rejected;
  695,17,11-17,Screen,Rejected;696,17,11-04,Screen,Rejected;697,17,11-16,Applied,Rejected;698,17,11-15,Applied,Withdrawn;699,17,11-26,Applied,Rejected;
  700,17,11-18,Applied,Rejected;701,17,11-12,Applied,Rejected;702,17,11-03,Applied,Rejected;703,17,11-15,Screen,Withdrawn;704,17,11-15,Applied,Withdrawn;
  705,17,11-28,Screen,Active;706,17,11-27,Applied,Rejected;707,17,11-16,Applied,Rejected;708,17,11-06,Panel,Rejected;709,17,11-03,Assessment,Rejected;
  710,17,11-15,Applied,Rejected;711,18,11-21,Applied,Rejected;712,18,11-28,Interview,Active;713,18,12-05,Applied,Active;714,18,12-06,Applied,Active;
  715,18,11-20,Applied,Rejected;716,18,11-18,Applied,Rejected;717,18,11-17,Applied,Rejected;718,18,11-17,Screen,Rejected;719,18,11-27,Applied,Rejected;
  720,18,12-07,Applied,Active;721,18,11-27,Screen,Active;722,18,12-07,Applied,Active;723,18,11-27,Applied,Rejected;724,18,12-03,Applied,Active;
  725,18,11-19,Applied,Rejected;726,18,11-28,Applied,Rejected;727,18,11-23,Applied,Rejected;728,18,11-16,Interview,Rejected;729,18,11-29,Applied,Withdrawn;
  730,18,11-24,Screen,Active;731,18,12-09,Applied,Rejected;732,18,11-17,Applied,Withdrawn;733,18,11-25,Screen,Active;734,18,11-26,Interview,Active;
  735,18,12-05,Applied,Rejected;736,18,11-19,Applied,Rejected;737,18,11-29,Screen,Active;738,18,11-23,Applied,Withdrawn;739,18,12-07,Interview,Active;
  740,18,11-21,Applied,Rejected;741,18,12-04,Applied,Rejected;742,18,12-01,Applied,Active;743,18,11-28,Applied,Rejected;744,18,12-10,Applied,Active;
  745,18,11-24,Applied,Rejected;746,18,11-28,Applied,Rejected;747,18,11-25,Applied,Rejected;748,18,11-29,Screen,Active;749,18,12-10,Applied,Rejected;
  750,18,11-25,Applied,Rejected;751,19,11-02,Assessment,Rejected;767,19,11-17,Applied,Withdrawn;769,19,11-13,Interview,Active;771,19,11-15,Panel,Active;
  772,19,11-13,Interview,Active;783,20,12-07,Applied,Active;784,20,12-05,Assessment,Active;785,20,12-05,Applied,Active;786,20,12-07,Screen,Active;
  787,20,12-03,Applied,Active;788,20,12-07,Applied,Active;789,20,12-10,Applied,Active;790,20,12-09,Applied,Active;791,20,12-08,Applied,Rejected;
  792,20,12-10,Applied,Rejected;793,20,12-08,Applied,Rejected;794,20,12-07,Applied,Active;795,20,12-03,Applied,Active;796,20,12-09,Applied,Rejected;
  797,20,12-07,Applied,Active;798,20,12-07,Applied,Rejected;799,20,12-05,Applied,Active
`);

/** The Applications tab, cut to the rows above and the 25 that got an offer, whose applied dates are left out. */
export const SAMPLE_APPLICATIONS: string[][] = [
  ['Application ID', 'Job ID', 'Applied Date', 'Current Stage', 'Status'],
  ...SAMPLE_OFFERS.slice(1).map(([, application, job, , , status]) => [application!, job!, '', status === 'Accepted' ? 'Hired' : 'Offer', status === 'Accepted' ? 'Hired' : 'Rejected']),
  ...RECENT_APPLICATIONS.map(([id, job, applied, stage, status]) => [`APP-${id!.padStart(4, '0')}`, `JOB-${job!.padStart(3, '0')}`, `2026-${applied}`, stage!, status!]),
];

/** A tab as the sheet reader gives it: one object per row, keyed by header. */
export function rowsOf(tab: string[][]): Record<string, string>[] {
  const [headers, ...body] = tab;
  return body.map((r) => Object.fromEntries(headers!.map((h, i) => [h, r[i] ?? ''])));
}

/** Imports the hiring tabs into an organisation, as a user would. Returns the data source of each. */
export async function seedHiringSample(prisma: PrismaClient, organisationId: string, readAt?: Date): Promise<Record<HiringKind, string>> {
  const ids = {} as Record<HiringKind, string>;
  for (const [kind, tab] of [['jobs', SAMPLE_JOBS], ['applications', SAMPLE_APPLICATIONS], ['offers', SAMPLE_OFFERS]] as const) {
    const source = await prisma.dataSource.create({ data: { organisationId, name: kind, kind: 'GOOGLE_SHEETS', status: 'ACTIVE', lastSyncedAt: readAt } });
    ids[kind] = source.id;
    const result = await importHiringRows(prisma, { organisationId, dataSourceId: source.id, target: { kind, columns: suggestHiringColumns(kind, tab[0]!) }, rows: rowsOf(tab) });
    if (result.errors.length) throw new Error(`The sample ${kind} did not import: ${result.errors[0]!.error}`);
  }
  return ids;
}

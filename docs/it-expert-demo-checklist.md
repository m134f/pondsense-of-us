# PondSense IT expert demo checklist

Use the same tasks and evidence for each evaluator. Record the software release, test date, hardware tested, and whether each task was demonstrated on the live site, in staging, or with a fixture. Use a test farmer and test fish group. Do not share real credentials, phone numbers, or farmer records as evidence.

| Task | Evidence to show |
| --- | --- |
| Track one ESP32 sample | Compare one measured sample on the LCD or Serial Monitor, Farmer Dashboard, and Session History. Record the sample time in PHT, telemetry ID where available, values, and units. Use a calibrated reference measurement to assess accuracy; agreement between screens only checks that they show the same reading. |
| Demonstrate Manual Analysis | Save a test using actual measurements. Leave any unmeasured parameters blank. Check that Session History records the source as Manual and that missing parameters are not shown as zero. |
| Demonstrate partial harvest | On a test group with 100 recorded fish, record a partial harvest of 40. Reopen the group and verify that the available count is 60. |
| Demonstrate access controls | Use the test accounts to check the authorized Admin passkey flow, farmer role separation, and logout. Never put the password, PIN, or recovery code in the questionnaire or screenshots. |
| Review Critical SMS | Show the simulated delivery, cooldown, and recovery test results separately from any documented live provider and handset delivery evidence. Do not send a real SMS during the shared demo. |

Record each result as **Observed**, **Not tested**, or **Not enabled**. Use N/A when an indicator cannot reasonably be rated. A short demo does not establish 24-hour uptime, solar runtime, workload capacity, or electrical safety. Keep responses to the revised 27-item instrument separate from responses to earlier versions.

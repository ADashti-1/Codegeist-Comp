/**
 * Demo safety case: Autonomous Emergency Braking (AEB) on a brake-by-wire
 * vehicle. Created in the judge's chosen Jira project by "Load demo safety case".
 *
 * It intentionally contains realistic defects so every SafetyThread rule fires:
 *  - HAZ-3 (LKA steering) has no safety goal            -> HAZ-001
 *  - FSR-4 is ASIL A under an ASIL B goal, no decomposition -> ASIL-001
 *  - FSR-4 has no TSR/implementation and no test         -> FSR-001, VER-001
 *  - TEST-2 (ramp limiter HIL) failed                     -> VER-002 (ASIL D)
 *  - IMPL-4 hotfix is not traced to any requirement       -> IMPL-001
 */

'use strict';

const DEMO_LABEL = 'safetythread-demo';

/** status: 'new' | 'indeterminate' | 'done' (target status category). */
const DEMO_ITEMS = [
  // Hazards (from HARA)
  { ref: 'HAZ-1', summary: '[HAZ] Unintended full AEB braking at highway speed (rear-end collision)', labels: ['fusa-hazard'], status: 'done', links: [] },
  { ref: 'HAZ-2', summary: '[HAZ] AEB fails to brake when collision is imminent (frontal collision)', labels: ['fusa-hazard'], status: 'done', links: [] },
  { ref: 'HAZ-3', summary: '[HAZ] Unintended steering torque from Lane Keep Assist', labels: ['fusa-hazard'], status: 'new', links: [] },

  // Safety goals
  { ref: 'SG-1', summary: '[SG] Avoid unintended AEB deceleration > 0.5 g without a valid obstacle', labels: ['fusa-safety-goal', 'asil-d'], status: 'done', links: ['HAZ-1'] },
  { ref: 'SG-2', summary: '[SG] Ensure AEB braking is available when a collision is imminent', labels: ['fusa-safety-goal', 'asil-b'], status: 'done', links: ['HAZ-2'] },

  // Functional safety requirements
  { ref: 'FSR-1', summary: '[FSR] Confirm radar targets with camera before AEB braking > 0.3 g', labels: ['fusa-fsr'], status: 'done', links: ['SG-1'] },
  { ref: 'FSR-2', summary: '[FSR] Limit deceleration ramp when radar and camera disagree', labels: ['fusa-fsr', 'asil-d'], status: 'indeterminate', links: ['SG-1'] },
  { ref: 'FSR-3', summary: '[FSR] Warn the driver at least 1.2 s before autonomous braking', labels: ['fusa-fsr'], status: 'done', links: ['SG-2'] },
  { ref: 'FSR-4', summary: '[FSR] Deliver brake request to the brake ECU within 150 ms', labels: ['fusa-fsr', 'asil-a'], status: 'new', links: ['SG-2'] },

  // Technical safety requirements
  { ref: 'TSR-1', summary: '[TSR] Sensor fusion cross-checks radar/camera object IDs every 20 ms cycle', labels: ['fusa-tsr'], status: 'done', links: ['FSR-1'] },
  { ref: 'TSR-2', summary: '[TSR] Brake ECU ramp limiter caps jerk at 10 m/s3 on sensor disagreement', labels: ['fusa-tsr'], status: 'indeterminate', links: ['FSR-2'] },
  { ref: 'TSR-3', summary: '[TSR] HMI chime and cluster icon via CAN frame 0x3A1', labels: ['fusa-tsr'], status: 'done', links: ['FSR-3'] },

  // Implementation (ordinary work items: unlabelled items are traced via links)
  { ref: 'IMPL-1', summary: 'Implement radar/camera fusion plausibility check in perception stack', labels: [], status: 'done', links: ['TSR-1'] },
  { ref: 'IMPL-2', summary: 'Brake ECU firmware: deceleration ramp limiter (v2.3)', labels: [], status: 'indeterminate', links: ['TSR-2'] },
  { ref: 'IMPL-3', summary: 'HMI: AEB pre-warning chime and cluster telltale', labels: [], status: 'done', links: ['TSR-3'] },
  { ref: 'IMPL-4', summary: 'Hotfix: suppress AEB below 10 km/h after field complaint', labels: ['fusa-impl'], status: 'indeterminate', links: [] },

  // Verification
  { ref: 'TEST-1', summary: '[TEST] HIL: ghost-target rejection with radar-only detections', labels: ['fusa-test'], status: 'done', links: ['TSR-1', 'IMPL-1'] },
  { ref: 'TEST-2', summary: '[TEST] HIL: ramp limiter under injected radar/camera disagreement', labels: ['fusa-test', 'test-failed'], status: 'indeterminate', links: ['TSR-2', 'IMPL-2'] },
  { ref: 'TEST-3', summary: '[TEST] Proving ground: pre-warning timing at 50/80/130 km/h', labels: ['fusa-test'], status: 'done', links: ['FSR-3', 'IMPL-3'] },
];

/**
 * Converts the demo spec into the REST-like issue shape the engine consumes
 * (used by unit tests and by the offline preview). Keys are synthetic.
 */
function demoAsIssues(prefix = 'AEB') {
  const keyOf = new Map(DEMO_ITEMS.map((d, i) => [d.ref, `${prefix}-${i + 1}`]));
  const linksOf = new Map(DEMO_ITEMS.map((d) => [d.ref, new Set(d.links)]));
  // Jira links are bidirectional: mirror them.
  for (const d of DEMO_ITEMS) for (const l of d.links) linksOf.get(l).add(d.ref);
  return DEMO_ITEMS.map((d, i) => ({
    id: String(10000 + i),
    key: keyOf.get(d.ref),
    fields: {
      summary: d.summary,
      labels: [...d.labels, DEMO_LABEL],
      status: { name: d.status === 'done' ? 'Done' : d.status === 'indeterminate' ? 'In Progress' : 'To Do', statusCategory: { key: d.status } },
      issuetype: { name: 'Task' },
      issuelinks: [...linksOf.get(d.ref)].map((r) => ({ type: { name: 'Relates' }, outwardIssue: { key: keyOf.get(r) } })),
    },
  }));
}

module.exports = { DEMO_ITEMS, DEMO_LABEL, demoAsIssues };

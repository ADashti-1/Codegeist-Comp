'use strict';

const AEB_COMPONENTS = [
  { id: 'sensor_input', name: '1. Camera / Radar Input', stage: 1 },
  { id: 'object_detection', name: '2. Object Detection', stage: 2 },
  { id: 'obstacle_classification', name: '3. Obstacle Classification', stage: 3 },
  { id: 'collision_prediction', name: '4. Collision Prediction', stage: 4 },
  { id: 'braking_decision', name: '5. Braking Decision Logic', stage: 5 },
  { id: 'brake_controller', name: '6. Brake Controller', stage: 6 },
  { id: 'brake_actuation', name: '7. Brake Actuation', stage: 7 },
  { id: 'driver_warning', name: '8. Driver Warning (HMI)', stage: 8 },
];

const DEFAULT_PARAMS = {
  speedKmh: 80,
  obstacleDistanceM: 45,
  sensorLatencyMs: 30,
  confidenceThreshold: 0.75,
  sensorFailure: false,
  missingSensorInput: false,
  classificationErrorPct: 2,
  decisionDelayMs: 25,
  actuationDelayMs: 60,
};

const SIMULATION_EQUATIONS = {
  disclaimer:
    'Deterministic analytical AEB pipeline model for engineering what-if exploration. NOT a validated vehicle dynamics simulator and NOT actual ISO 26262 verification.',
  equations: [
    'v0 = speedKmh / 3.6  (m/s)',
    'totalLatencyMs = sensorLatencyMs + detectionDelayMs(20) + decisionDelayMs + actuationDelayMs',
    'freeTravelM = v0 * (totalLatencyMs / 1000)',
    'effectiveDecelMs2 = sensorFailure || missingSensorInput ? 0 : max(2.0, 9.0 * (1 - classificationErrorPct / 100) * min(1, 1.15 - (confidenceThreshold - 0.7) * 0.5))',
    'brakingDistanceM = effectiveDecelMs2 > 0 ? (v0^2) / (2 * effectiveDecelMs2) : Infinity',
    'stoppingDistanceM = freeTravelM + brakingDistanceM',
    'safetyMarginM = obstacleDistanceM - stoppingDistanceM',
  ],
};

function computeMetrics(p) {
  const v0 = Math.max(0, Number(p.speedKmh) || 0) / 3.6;
  const dist = Math.max(1, Number(p.obstacleDistanceM) || 45);
  const sensorLat = Math.max(0, Number(p.sensorLatencyMs) || 0);
  const decDelay = Math.max(0, Number(p.decisionDelayMs) || 0);
  const actDelay = Math.max(0, Number(p.actuationDelayMs) || 0);
  const conf = Math.min(0.99, Math.max(0.1, Number(p.confidenceThreshold) || 0.75));
  const classErr = Math.min(100, Math.max(0, Number(p.classificationErrorPct) || 0));

  const totalLatencyMs = sensorLat + 20 + decDelay + actDelay;
  const freeTravelM = v0 * (totalLatencyMs / 1000);

  const disabled = Boolean(p.sensorFailure || p.missingSensorInput);
  const confPenalty = conf > 0.88 ? 0.85 : 1.0;
  const effectiveDecelMs2 = disabled ? 0 : Math.max(2.0, 9.0 * (1 - classErr / 100) * confPenalty);
  const brakingDistanceM = effectiveDecelMs2 > 0 ? (v0 * v0) / (2 * effectiveDecelMs2) : 9999;
  const stoppingDistanceM = freeTravelM + brakingDistanceM;
  const safetyMarginM = dist - stoppingDistanceM;
  const collisionAvoided = !disabled && safetyMarginM >= 0;

  let impactSpeedKmh = 0;
  if (!collisionAvoided) {
    if (disabled) {
      impactSpeedKmh = v0 * 3.6;
    } else {
      const remDist = Math.max(0, dist - freeTravelM);
      const vImpactSq = Math.max(0, v0 * v0 - 2 * effectiveDecelMs2 * remDist);
      impactSpeedKmh = Math.sqrt(vImpactSq) * 3.6;
    }
  }

  const ttcS = v0 > 0 ? dist / v0 : 99;
  const warningLeadTimeS = Math.max(0, ttcS - (sensorLat + 20 + decDelay) / 1000);

  return {
    totalLatencyMs: Math.round(totalLatencyMs),
    freeTravelM: Number(freeTravelM.toFixed(2)),
    effectiveDecelMs2: Number(effectiveDecelMs2.toFixed(2)),
    brakingDistanceM: Number(Math.min(9999, brakingDistanceM).toFixed(2)),
    stoppingDistanceM: Number(Math.min(9999, stoppingDistanceM).toFixed(2)),
    safetyMarginM: Number(Math.max(-9999, safetyMarginM).toFixed(2)),
    collisionAvoided,
    impactSpeedKmh: Number(impactSpeedKmh.toFixed(1)),
    warningLeadTimeS: Number(warningLeadTimeS.toFixed(2)),
  };
}

/**
 * Runs a deterministic AEB what-if simulation and maps affected components to
 * Jira safety requirements without treating simulation as actual verification.
 */
function runAebSimulation(params = {}, baselineParams = DEFAULT_PARAMS, graph = null) {
  const merged = { ...DEFAULT_PARAMS, ...params };
  const base = { ...DEFAULT_PARAMS, ...baselineParams };

  const outputs = computeMetrics(merged);
  const baseline = computeMetrics(base);

  const componentStates = {
    sensor_input: merged.sensorFailure || merged.missingSensorInput ? 'FAILED' : merged.sensorLatencyMs > 50 ? 'DEGRADED' : 'NOMINAL',
    object_detection: merged.sensorFailure || merged.missingSensorInput ? 'FAILED' : merged.confidenceThreshold > 0.88 ? 'DEGRADED' : 'NOMINAL',
    obstacle_classification: merged.sensorFailure || merged.missingSensorInput ? 'FAILED' : merged.classificationErrorPct > 10 ? 'DEGRADED' : 'NOMINAL',
    collision_prediction: merged.sensorFailure || merged.missingSensorInput ? 'FAILED' : outputs.totalLatencyMs > 150 ? 'DEGRADED' : 'NOMINAL',
    braking_decision: merged.sensorFailure || merged.missingSensorInput ? 'FAILED' : merged.decisionDelayMs > 50 ? 'DEGRADED' : 'NOMINAL',
    brake_controller: merged.sensorFailure || merged.missingSensorInput ? 'FAILED' : !outputs.collisionAvoided ? 'DEGRADED' : 'NOMINAL',
    brake_actuation: merged.sensorFailure || merged.missingSensorInput ? 'FAILED' : merged.actuationDelayMs > 100 ? 'DEGRADED' : 'NOMINAL',
    driver_warning: outputs.warningLeadTimeS < 1.2 ? 'DEGRADED' : 'NOMINAL',
  };

  const timeline = [
    { tMs: 0, component: 'sensor_input', event: `Obstacle at ${merged.obstacleDistanceM} m (${merged.speedKmh} km/h)` },
    { tMs: merged.sensorLatencyMs, component: 'object_detection', event: merged.missingSensorInput ? 'Missing sensor frame!' : 'Sensor frame acquired' },
    { tMs: merged.sensorLatencyMs + 20, component: 'obstacle_classification', event: `Classification (${merged.classificationErrorPct}% error rate)` },
    { tMs: merged.sensorLatencyMs + 20 + merged.decisionDelayMs, component: 'braking_decision', event: merged.sensorFailure ? 'AEB inhibited (sensor failure)' : 'AEB braking requested' },
    { tMs: outputs.totalLatencyMs, component: 'brake_actuation', event: `Actuation engaged (${outputs.effectiveDecelMs2} m/s²)` },
  ];

  const beforeAfter = {
    stoppingDistanceDeltaM: Number((outputs.stoppingDistanceM - baseline.stoppingDistanceM).toFixed(2)),
    safetyMarginDeltaM: Number((outputs.safetyMarginM - baseline.safetyMarginM).toFixed(2)),
    latencyDeltaMs: outputs.totalLatencyMs - baseline.totalLatencyMs,
  };

  const affectedRequirements = [];
  if (graph && graph.nodes) {
    for (const n of graph.nodes.values()) {
      const s = (n.summary || '').toLowerCase();
      if (
        (componentStates.sensor_input !== 'NOMINAL' && (s.includes('radar') || s.includes('camera') || s.includes('sensor'))) ||
        (componentStates.brake_controller !== 'NOMINAL' && (s.includes('brake') || s.includes('ramp'))) ||
        (componentStates.driver_warning !== 'NOMINAL' && (s.includes('warn') || s.includes('hmi')))
      ) {
        affectedRequirements.push({ key: n.key, summary: n.summary, asil: n.asil || 'n/a' });
      }
    }
  }

  const proposedVerificationScenarios = [
    {
      source: 'SIMULATED_PROPOSAL',
      title: `HIL Test: AEB at ${merged.speedKmh} km/h, ${merged.sensorLatencyMs}ms sensor latency`,
      rationale: outputs.collisionAvoided
        ? `Verify stopping margin (${outputs.safetyMarginM} m) under ${outputs.totalLatencyMs} ms pipeline latency.`
        : `CRITICAL: Simulated collision at ${outputs.impactSpeedKmh} km/h. Verify mitigation / requirement bounds.`,
    },
  ];

  return {
    source: 'SIMULATED_RESULT',
    params: merged,
    outputs,
    baseline,
    beforeAfter,
    componentStates,
    timeline,
    affectedRequirements,
    proposedVerificationScenarios,
  };
}

module.exports = {
  AEB_COMPONENTS,
  DEFAULT_PARAMS,
  SIMULATION_EQUATIONS,
  runAebSimulation,
};

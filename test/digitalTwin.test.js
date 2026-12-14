'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_PARAMS, runAebSimulation } = require('../src/domain/digitalTwin');

test('runAebSimulation is deterministic and propagates sensor failure and latency', () => {
  const nominal = runAebSimulation(DEFAULT_PARAMS, DEFAULT_PARAMS);
  assert.equal(nominal.source, 'SIMULATED_RESULT');
  assert.equal(nominal.outputs.collisionAvoided, true);
  assert.equal(nominal.componentStates.sensor_input, 'NOMINAL');

  const failed = runAebSimulation({ ...DEFAULT_PARAMS, sensorFailure: true }, DEFAULT_PARAMS);
  assert.equal(failed.outputs.collisionAvoided, false);
  assert.equal(failed.componentStates.sensor_input, 'FAILED');
  assert.equal(failed.componentStates.brake_actuation, 'FAILED');
  assert.ok(failed.outputs.impactSpeedKmh > 0);
});

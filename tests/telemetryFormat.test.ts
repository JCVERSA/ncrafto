import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampPercentage,
  getDiagnosticStatusPresentation,
  getServerStatusPresentation,
  isThresholdExceeded,
} from '../src/utils/telemetryFormat.ts';

test('getServerStatusPresentation maps every ServerLifecycle state cleanly', () => {
  assert.deepEqual(getServerStatusPresentation('running'), {
    label: 'Online (Simulated)',
    shortLabel: 'Online',
    tone: 'moss',
    pulse: true,
  });
  assert.deepEqual(getServerStatusPresentation('starting'), {
    label: 'Starting…',
    shortLabel: 'Starting',
    tone: 'magma',
    pulse: true,
  });
  assert.deepEqual(getServerStatusPresentation('stopping'), {
    label: 'Stopping…',
    shortLabel: 'Stopping',
    tone: 'magma',
    pulse: true,
  });
  assert.deepEqual(getServerStatusPresentation('failed'), {
    label: 'Fault',
    shortLabel: 'Fault',
    tone: 'danger',
    pulse: false,
  });
  assert.deepEqual(getServerStatusPresentation('stopped'), {
    label: 'Stopped',
    shortLabel: 'Stopped',
    tone: 'neutral',
    pulse: false,
  });
});

test('getDiagnosticStatusPresentation distinguishes ok, warning, and failed', () => {
  assert.deepEqual(getDiagnosticStatusPresentation('ok'), {
    label: 'Healthy',
    tone: 'moss',
  });
  assert.deepEqual(getDiagnosticStatusPresentation('warning'), {
    label: 'Degraded · Warning',
    tone: 'magma',
  });
  assert.deepEqual(getDiagnosticStatusPresentation('failed'), {
    label: 'Failed',
    tone: 'danger',
  });
});

test('clampPercentage and isThresholdExceeded handle nulls, bounds, and modes safely', () => {
  assert.equal(clampPercentage(null, 100), 0);
  assert.equal(clampPercentage(Number.NaN, 100), 0);
  assert.equal(clampPercentage(50, 0), 0);
  assert.equal(clampPercentage(-20, 100), 0);
  assert.equal(clampPercentage(140, 100), 100);
  assert.equal(clampPercentage(4, 8), 50);

  assert.equal(isThresholdExceeded(null, 85, 'above'), false);
  assert.equal(isThresholdExceeded(84.9, 85, 'above'), false);
  assert.equal(isThresholdExceeded(85, 85, 'above'), true);
  assert.equal(isThresholdExceeded(4.9, 5, 'below'), true);
  assert.equal(isThresholdExceeded(5, 5, 'below'), false);
});

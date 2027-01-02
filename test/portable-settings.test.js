import test from 'node:test';
import assert from 'node:assert/strict';
import { mergePortableWebSettings, normalizePortableWebSettings } from '../server/utils/portableSettings.js';

test('portable web settings include current functional preferences', () => {
  assert.deepEqual(normalizePortableWebSettings({
    primary_callsign: 'BH2VSQ',
    theme: 'dark',
    continuous_log: true,
    nfc_port: 'COM4',
    nfc_baudrate: 115200,
    update_repo: 'https://github.com/BH2VSQ/QSLCard-Manager',
    qsl_query_base_url: 'https://qsl.example.com///',
  }), {
    primary_callsign: 'BH2VSQ',
    theme: 'dark',
    continuous_log: true,
    nfc_port: 'COM4',
    nfc_baudrate: 115200,
    update_repo: 'https://github.com/BH2VSQ/QSLCard-Manager',
    qsl_query_base_url: 'https://qsl.example.com',
  });
});

test('portable web settings reject secrets and deployment-specific values', () => {
  assert.deepEqual(normalizePortableWebSettings({
    admin_password: 'secret',
    api_key: 'secret',
    database_path: '/srv/qsl/data.db',
    nfc_baudrate: 'fast',
    theme: 'neon',
    continuous_log: 'true',
  }), {});
});

test('partial restore settings preserve only validated provided fields', () => {
  assert.deepEqual(normalizePortableWebSettings({
    qsl_query_base_url: '  https://qsl.example.com///  ',
    update_repo: 'https://github.com/BH2VSQ/QSLCard-Manager',
    theme: 'light',
  }), {
    qsl_query_base_url: 'https://qsl.example.com',
    update_repo: 'https://github.com/BH2VSQ/QSLCard-Manager',
    theme: 'light',
  });
});

test('restoring portable settings preserves destination-only configuration', () => {
  assert.deepEqual(mergePortableWebSettings({
    api_token: 'destination-secret',
    storage_path: '/srv/qsl/data',
    custom_deployment_flag: true,
    primary_callsign: 'OLD1ABC',
  }, {
    primary_callsign: 'BH2VSQ',
    qsl_query_base_url: 'https://qsl.example.com',
    api_token: 'source-secret',
  }), {
    api_token: 'destination-secret',
    storage_path: '/srv/qsl/data',
    custom_deployment_flag: true,
    primary_callsign: 'BH2VSQ',
    qsl_query_base_url: 'https://qsl.example.com',
  });
});

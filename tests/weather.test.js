'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const weatherCodes = require('../js/weatherCodes.js');
const api = require('../js/api.js');
const parser = require('../js/parser.js');

test('weatherCodes resolves WMO codes, wind cardinals, AQI, and day/night SVGs', () => {
  assert.equal(weatherCodes.getWeatherMeta(0).label, 'Clear Sky');
  assert.equal(weatherCodes.getWeatherMeta(95).category, 'rain');
  assert.equal(weatherCodes.getWeatherMeta(999).label, 'Unknown Conditions');

  assert.equal(weatherCodes.degreesToCardinal(0), 'N');
  assert.equal(weatherCodes.degreesToCardinal(90), 'E');
  assert.equal(weatherCodes.degreesToCardinal(225), 'SW');
  assert.equal(weatherCodes.degreesToCardinal(null), '—');

  assert.equal(weatherCodes.classifyUsAqi(32).label, 'Good');
  assert.equal(weatherCodes.classifyUsAqi(88).label, 'Moderate');
  assert.equal(weatherCodes.classifyUsAqi(180).label, 'Unhealthy');

  const daySvg = weatherCodes.getWeatherIconSvg(0, true);
  const nightSvg = weatherCodes.getWeatherIconSvg(0, false);
  assert.ok(daySvg.includes('<svg') && daySvg.includes('#FBBF24'));
  assert.ok(nightSvg.includes('<svg') && !nightSvg.includes('#FBBF24'));
});

test('api.fetchJson handles success, HTTP errors, malformed JSON, network failures, and timeouts', async () => {
  const telemetry = [];
  const okFetch = async () =>
    new Response(JSON.stringify({ current: { temperature_2m: 21.5 } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });

  const okResult = await api.fetchJson('https://example.test/weather', {
    fetchImpl: okFetch,
    label: 'Unit Test OK',
    onTelemetry: (entry) => telemetry.push(entry)
  });
  assert.equal(okResult.current.temperature_2m, 21.5);
  assert.equal(telemetry.length, 1);
  assert.equal(telemetry[0].ok, true);

  // HTTP 500
  await assert.rejects(
    () =>
      api.fetchJson('https://example.test/500', {
        fetchImpl: async () =>
          new Response(JSON.stringify({ error: true, reason: 'Backend down' }), {
            status: 500,
            statusText: 'Internal Server Error'
          })
      }),
    (err) => err instanceof api.WeatherApiError && err.code === 'SERVER_ERROR' && err.status === 500
  );

  // HTTP 429 Rate limit
  await assert.rejects(
    () =>
      api.fetchJson('https://example.test/429', {
        fetchImpl: async () => new Response('{}', { status: 429, statusText: 'Too Many Requests' })
      }),
    (err) => err instanceof api.WeatherApiError && err.code === 'RATE_LIMITED'
  );

  // Simulated scenarios
  await assert.rejects(() => api.simulateErrorScenario('network'), (e) => e.code === 'NETWORK_ERROR');
  await assert.rejects(() => api.simulateErrorScenario('timeout'), (e) => e.code === 'TIMEOUT_ERROR');
  await assert.rejects(() => api.simulateErrorScenario('notFound'), (e) => e.code === 'NOT_FOUND');
  await assert.rejects(() => api.simulateErrorScenario('malformed'), (e) => e.code === 'PARSE_ERROR');
});

test('api.geocodeCity validates blank queries and empty geocoding results', async () => {
  await assert.rejects(
    () => api.geocodeCity('   '),
    (err) => err instanceof api.WeatherApiError && err.code === 'VALIDATION_ERROR'
  );

  await assert.rejects(
    () =>
      api.geocodeCity('NoSuchPlaceXYZ', {
        fetchImpl: async () =>
          new Response(JSON.stringify({ generationtime_ms: 0.2 }), { status: 200 })
      }),
    (err) => err instanceof api.WeatherApiError && err.code === 'NOT_FOUND'
  );
});

test('api.fetchWeatherBundle degrades gracefully when Air Quality fails', async () => {
  const sampleForecast = {
    latitude: 51.5,
    longitude: -0.12,
    timezone: 'Europe/London',
    current: { time: '2026-12-07T10:00', temperature_2m: 9 },
    hourly: { time: ['2026-12-07T10:00'], temperature_2m: [9] },
    daily: { time: ['2026-12-07'], temperature_2m_max: [11], temperature_2m_min: [5] }
  };

  const mockFetch = async (url) => {
    if (url.includes('air-quality-api')) {
      return new Response('Server Error', { status: 503, statusText: 'Service Unavailable' });
    }
    return new Response(JSON.stringify(sampleForecast), { status: 200 });
  };

  const bundle = await api.fetchWeatherBundle(
    { latitude: 51.5, longitude: -0.12 },
    { fetchImpl: mockFetch }
  );

  assert.equal(bundle.forecastRaw.current.temperature_2m, 9);
  assert.equal(bundle.airQualityRaw, null);
  assert.equal(bundle.warnings.length, 1);
  assert.ok(bundle.warnings[0].includes('SERVER_ERROR'));
});

test('parser.parseDashboardData parses complex nested JSON into normalized view model', () => {
  const mockLocation = {
    name: 'Tokyo',
    admin1: 'Tokyo',
    country: 'Japan',
    country_code: 'JP',
    latitude: 35.6895,
    longitude: 139.6917,
    elevation: 40,
    population: 9733276,
    postcodes: ['100-0001']
  };

  const mockForecast = {
    latitude: 35.7,
    longitude: 139.6875,
    elevation: 40,
    timezone: 'Asia/Tokyo',
    timezone_abbreviation: 'JST',
    current_units: {
      temperature_2m: '°C',
      relative_humidity_2m: '%',
      wind_speed_10m: 'km/h',
      precipitation: 'mm',
      pressure_msl: 'hPa',
      cloud_cover: '%'
    },
    current: {
      time: '2026-12-07T14:15',
      temperature_2m: 14.3,
      relative_humidity_2m: 48,
      apparent_temperature: 12.1,
      is_day: 1,
      precipitation: 0,
      weather_code: 2,
      cloud_cover: 40,
      pressure_msl: 1018.4,
      surface_pressure: 1013.6,
      wind_speed_10m: 14.8,
      wind_direction_10m: 315,
      wind_gusts_10m: 24.5
    },
    hourly_units: { dew_point_2m: '°C' },
    hourly: {
      time: ['2026-12-07T13:00', '2026-12-07T14:00', '2026-12-07T15:00'],
      temperature_2m: [13.9, 14.3, 13.7],
      relative_humidity_2m: [50, 48, 52],
      dew_point_2m: [3.6, 3.4, 4.0],
      precipitation_probability: [0, 10, 15],
      weather_code: [1, 2, 3],
      wind_speed_10m: [12.0, 14.8, 13.2],
      is_day: [1, 1, 1]
    },
    daily_units: { temperature_2m_max: '°C', temperature_2m_min: '°C' },
    daily: {
      time: ['2026-12-07', '2026-12-08'],
      weather_code: [2, 61],
      temperature_2m_max: [15.2, 11.4],
      temperature_2m_min: [6.1, 4.0],
      sunrise: ['2026-12-07T06:37', '2026-12-08T06:38'],
      sunset: ['2026-12-07T16:28', '2026-12-08T16:28'],
      uv_index_max: [3.5, 1.8],
      precipitation_probability_max: [15, 75],
      wind_speed_10m_max: [18.2, 22.4]
    }
  };

  const mockAirQuality = {
    current_units: { pm2_5: 'µg/m³' },
    current: {
      us_aqi: 42,
      european_aqi: 28,
      pm2_5: 9.8,
      pm10: 15.1,
      uv_index: 3.1
    }
  };

  const vm = parser.parseDashboardData({
    location: mockLocation,
    forecastRaw: mockForecast,
    airQualityRaw: mockAirQuality,
    unitSystem: 'metric'
  });

  assert.equal(vm.location.name, 'Tokyo');
  assert.equal(vm.location.timezone, 'Asia/Tokyo');
  assert.equal(vm.current.temperature, 14.3);
  assert.equal(vm.current.humidity, 48);
  assert.equal(vm.current.windSpeed, 14.8);
  assert.equal(vm.current.windCardinal, 'NW');
  assert.equal(vm.current.dewPoint, 3.4); // Matched 14:00 hour index (index 1)
  assert.equal(vm.current.weatherMeta.label, 'Partly Cloudy');
  assert.equal(vm.hourly.length, 2); // Sliced from current hour 14:00 onward
  assert.equal(vm.hourly[0].label, 'Now');
  assert.equal(vm.hourly[1].label, '3 PM');
  assert.equal(vm.daily.length, 2);
  assert.equal(vm.daily[0].dayName, 'Today');
  assert.equal(vm.daily[1].dayName, 'Tomorrow');
  assert.equal(vm.airQuality.available, true);
  assert.equal(vm.airQuality.rating.label, 'Good');
  assert.ok(vm.current.daylightProgress > 0.7 && vm.current.daylightProgress < 0.85);
});

test('index.html defines every DOM id and asset referenced by js/app.js', () => {
  const rootDir = path.resolve(__dirname, '..');
  const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const appSource = fs.readFileSync(path.join(rootDir, 'js', 'app.js'), 'utf8');

  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const referencedIds = [...appSource.matchAll(/document\.getElementById\('([^']+)'\)/g)].map((m) => m[1]);

  assert.ok(referencedIds.length > 20, 'Expected app.js to reference dashboard element IDs');
  for (const id of referencedIds) {
    assert.ok(htmlIds.has(id), `Missing id="${id}" in index.html`);
  }

  const localAssets = [
    ...html.matchAll(/<script[^>]+src="([^"]+)"/g),
    ...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)
  ]
    .map((m) => m[1])
    .filter((href) => !href.startsWith('http'));

  assert.ok(localAssets.length >= 5);
  for (const asset of localAssets) {
    assert.ok(fs.existsSync(path.join(rootDir, asset)), `Missing local asset ${asset}`);
  }
});

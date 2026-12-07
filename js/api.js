/**
 * Asynchronous REST API Client using Fetch API, async/await,
 * AbortController timeouts, Promise.allSettled, and structured error handling.
 */
(function (root) {
  'use strict';

  const ENDPOINTS = Object.freeze({
    geocoding: 'https://geocoding-api.open-meteo.com/v1/search',
    forecast: 'https://api.open-meteo.com/v1/forecast',
    airQuality: 'https://air-quality-api.open-meteo.com/v1/air-quality',
    reverseGeocode: 'https://api.bigdatacloud.net/data/reverse-geocode-client'
  });

  const DEFAULT_TIMEOUT_MS = 10000;

  /**
   * Custom typed Error class for all weather API and network failures.
   */
  class WeatherApiError extends Error {
    /**
     * @param {string} message
     * @param {{ code?: string, title?: string, status?: number|null, endpoint?: string, detail?: string, retryable?: boolean, cause?: unknown }} [meta]
     */
    constructor(message, meta = {}) {
      super(message);
      this.name = 'WeatherApiError';
      this.code = meta.code || 'API_ERROR';
      this.title = meta.title || 'Weather Request Failed';
      this.status = meta.status ?? null;
      this.endpoint = meta.endpoint || '';
      this.detail = meta.detail || '';
      this.retryable = meta.retryable !== undefined ? meta.retryable : true;
      if (meta.cause !== undefined) {
        this.cause = meta.cause;
      }
    }
  }

  /**
   * Checks whether the runtime reports an offline browser state.
   * @returns {boolean}
   */
  function isNavigatorOffline() {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
  }

  /**
   * Executes a GET request with Fetch API + async/await, timeout control,
   * HTTP status checks, safe JSON parsing, and telemetry logging.
   *
   * @param {string} url
   * @param {{
   *   timeoutMs?: number,
   *   signal?: AbortSignal,
   *   fetchImpl?: typeof fetch,
   *   label?: string,
   *   onTelemetry?: (entry: object) => void
   * }} [options]
   * @returns {Promise<any>}
   */
  async function fetchJson(url, options = {}) {
    const {
      timeoutMs = DEFAULT_TIMEOUT_MS,
      signal: externalSignal,
      fetchImpl = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
      label = 'REST Request',
      onTelemetry
    } = options;

    if (!fetchImpl) {
      throw new WeatherApiError('Fetch API is not supported in this environment.', {
        code: 'UNSUPPORTED_ENV',
        title: 'Unsupported Runtime',
        endpoint: url,
        retryable: false
      });
    }

    if (isNavigatorOffline()) {
      throw new WeatherApiError(
        'Your browser appears to be offline. Reconnect to the internet and try again.',
        {
          code: 'OFFLINE_ERROR',
          title: 'No Internet Connection',
          endpoint: url,
          detail: 'navigator.onLine === false',
          retryable: true
        }
      );
    }

    const controller = new AbortController();
    let timedOut = false;
    let externalAborted = false;

    const onExternalAbort = () => {
      externalAborted = true;
      controller.abort();
    };

    if (externalSignal) {
      if (externalSignal.aborted) {
        externalAborted = true;
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const timer = timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let status = null;

    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });

      status = response.status;
      const rawText = await response.text();
      const elapsedMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt);

      let data;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch (parseErr) {
        if (!response.ok) {
          throw buildHttpError(response.status, response.statusText, url, rawText.slice(0, 160));
        }
        throw new WeatherApiError(
          'Received malformed JSON data from the weather service.',
          {
            code: 'PARSE_ERROR',
            title: 'Invalid JSON Response',
            status: response.status,
            endpoint: url,
            detail: parseErr.message,
            cause: parseErr
          }
        );
      }

      if (!response.ok) {
        const apiReason = data && (data.reason || data.message || data.error);
        throw buildHttpError(response.status, response.statusText, url, apiReason ? String(apiReason) : '');
      }

      if (data === null || typeof data !== 'object') {
        throw new WeatherApiError(
          'The API returned an empty or non-object JSON payload.',
          {
            code: 'SCHEMA_ERROR',
            title: 'Unexpected Payload Shape',
            status: response.status,
            endpoint: url,
            detail: `Expected JSON object, received ${data === null ? 'null' : typeof data}`
          }
        );
      }

      if (data.error === true) {
        throw new WeatherApiError(
          data.reason || 'The weather API rejected the request parameters.',
          {
            code: 'API_REJECTED',
            title: 'API Query Error',
            status: response.status,
            endpoint: url,
            detail: data.reason || 'error: true'
          }
        );
      }

      if (typeof onTelemetry === 'function') {
        onTelemetry({
          label,
          url,
          status,
          ok: true,
          durationMs: elapsedMs,
          bytes: rawText.length,
          timestamp: new Date().toISOString()
        });
      }

      return data;
    } catch (err) {
      const elapsedMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt);

      let mappedError;
      if (err instanceof WeatherApiError) {
        mappedError = err;
      } else if (externalAborted) {
        mappedError = new WeatherApiError('Request was superseded by a newer search.', {
          code: 'ABORTED',
          title: 'Request Cancelled',
          endpoint: url,
          retryable: false,
          cause: err
        });
      } else if (timedOut || err.name === 'AbortError') {
        mappedError = new WeatherApiError(
          `The weather service took longer than ${Math.round(timeoutMs / 1000)}s to respond.`,
          {
            code: 'TIMEOUT_ERROR',
            title: 'Request Timed Out',
            endpoint: url,
            detail: `Aborted after ${elapsedMs}ms`,
            retryable: true,
            cause: err
          }
        );
      } else {
        mappedError = new WeatherApiError(
          isNavigatorOffline()
            ? 'Network connection was lost while fetching weather data.'
            : 'Failed to reach the weather API. Check your internet connection or firewall.',
          {
            code: isNavigatorOffline() ? 'OFFLINE_ERROR' : 'NETWORK_ERROR',
            title: isNavigatorOffline() ? 'Connection Lost' : 'Network Request Failed',
            endpoint: url,
            detail: err && err.message ? err.message : 'Fetch rejected',
            retryable: true,
            cause: err
          }
        );
      }

      if (typeof onTelemetry === 'function' && mappedError.code !== 'ABORTED') {
        onTelemetry({
          label,
          url,
          status,
          ok: false,
          errorCode: mappedError.code,
          errorMessage: mappedError.message,
          durationMs: elapsedMs,
          timestamp: new Date().toISOString()
        });
      }

      throw mappedError;
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  /**
   * Maps HTTP status codes into descriptive WeatherApiError instances.
   * @param {number} status
   * @param {string} statusText
   * @param {string} url
   * @param {string} detail
   * @returns {WeatherApiError}
   */
  function buildHttpError(status, statusText, url, detail) {
    if (status === 404) {
      return new WeatherApiError('Requested weather resource or endpoint was not found (HTTP 404).', {
        code: 'NOT_FOUND',
        title: 'Resource Not Found (404)',
        status,
        endpoint: url,
        detail: detail || statusText
      });
    }
    if (status === 429) {
      return new WeatherApiError('Rate limit reached. Please wait a few seconds before trying again.', {
        code: 'RATE_LIMITED',
        title: 'Too Many Requests (429)',
        status,
        endpoint: url,
        detail: detail || statusText
      });
    }
    if (status >= 500) {
      return new WeatherApiError('The upstream weather server encountered an internal error. Please retry shortly.', {
        code: 'SERVER_ERROR',
        title: `Upstream Server Error (${status})`,
        status,
        endpoint: url,
        detail: detail || statusText
      });
    }
    return new WeatherApiError(`Weather service returned HTTP ${status}${statusText ? ` (${statusText})` : ''}.`, {
      code: 'HTTP_ERROR',
      title: `HTTP Error ${status}`,
      status,
      endpoint: url,
      detail: detail || statusText
    });
  }

  /**
   * Searches matching cities via Open-Meteo Geocoding REST API.
   * @param {string} query
   * @param {{ count?: number, signal?: AbortSignal, fetchImpl?: typeof fetch, onTelemetry?: Function }} [options]
   * @returns {Promise<{ results: Array<object>, raw: object }>}
   */
  async function searchCities(query, options = {}) {
    const trimmed = String(query || '').trim();
    if (!trimmed) {
      throw new WeatherApiError('Please enter a city name to search.', {
        code: 'VALIDATION_ERROR',
        title: 'City Name Required',
        retryable: false
      });
    }

    const params = new URLSearchParams({
      name: trimmed,
      count: String(options.count || 6),
      language: 'en',
      format: 'json'
    });

    const url = `${ENDPOINTS.geocoding}?${params.toString()}`;
    const raw = await fetchJson(url, {
      ...options,
      label: `Geocoding (${trimmed})`
    });

    const results = Array.isArray(raw.results) ? raw.results : [];
    return { results, raw };
  }

  /**
   * Resolves a city name directly to the best matching location, throwing NOT_FOUND if empty.
   * @param {string} query
   * @param {object} [options]
   * @returns {Promise<{ location: object, raw: object }>}
   */
  async function geocodeCity(query, options = {}) {
    const { results, raw } = await searchCities(query, { ...options, count: 6 });
    if (results.length === 0) {
      throw new WeatherApiError(
        `No matching city found for "${String(query).trim()}". Check the spelling or try adding a country (e.g. "Paris, France").`,
        {
          code: 'NOT_FOUND',
          title: 'City Not Found',
          status: 404,
          endpoint: ENDPOINTS.geocoding,
          detail: `Empty geocoding results[] for "${String(query).trim()}"`,
          retryable: false
        }
      );
    }
    return { location: results[0], raw };
  }

  /**
   * Reverse geocodes latitude/longitude coordinates into city metadata.
   * @param {number} latitude
   * @param {number} longitude
   * @param {object} [options]
   * @returns {Promise<{ location: object, raw: object }>}
   */
  async function reverseGeocode(latitude, longitude, options = {}) {
    const params = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      localityLanguage: 'en'
    });
    const url = `${ENDPOINTS.reverseGeocode}?${params.toString()}`;
    const raw = await fetchJson(url, {
      ...options,
      label: 'Reverse Geocode'
    });

    const cityName = raw.city || raw.locality || raw.principalSubdivision || 'Current Location';
    return {
      location: {
        name: cityName,
        latitude: Number(latitude),
        longitude: Number(longitude),
        country: raw.countryName || '',
        country_code: raw.countryCode || '',
        admin1: raw.principalSubdivision || '',
        elevation: null,
        timezone: 'auto'
      },
      raw
    };
  }

  /**
   * Fetches current, hourly (48h), and daily (7d) forecast JSON for given coordinates.
   * @param {number} latitude
   * @param {number} longitude
   * @param {{ unitSystem?: 'metric'|'imperial', signal?: AbortSignal, fetchImpl?: typeof fetch, onTelemetry?: Function }} [options]
   * @returns {Promise<object>}
   */
  async function fetchForecast(latitude, longitude, options = {}) {
    if (!Number.isFinite(Number(latitude)) || !Number.isFinite(Number(longitude))) {
      throw new WeatherApiError('Invalid geographic coordinates provided.', {
        code: 'VALIDATION_ERROR',
        title: 'Invalid Coordinates',
        retryable: false
      });
    }

    const isImperial = options.unitSystem === 'imperial';
    const params = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      current: [
        'temperature_2m',
        'relative_humidity_2m',
        'apparent_temperature',
        'is_day',
        'precipitation',
        'weather_code',
        'cloud_cover',
        'pressure_msl',
        'surface_pressure',
        'wind_speed_10m',
        'wind_direction_10m',
        'wind_gusts_10m'
      ].join(','),
      hourly: [
        'temperature_2m',
        'relative_humidity_2m',
        'dew_point_2m',
        'precipitation_probability',
        'weather_code',
        'wind_speed_10m',
        'is_day'
      ].join(','),
      daily: [
        'weather_code',
        'temperature_2m_max',
        'temperature_2m_min',
        'sunrise',
        'sunset',
        'uv_index_max',
        'precipitation_probability_max',
        'wind_speed_10m_max'
      ].join(','),
      temperature_unit: isImperial ? 'fahrenheit' : 'celsius',
      wind_speed_unit: isImperial ? 'mph' : 'kmh',
      precipitation_unit: isImperial ? 'inch' : 'mm',
      timezone: 'auto',
      forecast_days: '7'
    });

    const url = `${ENDPOINTS.forecast}?${params.toString()}`;
    const data = await fetchJson(url, {
      ...options,
      label: 'Weather Forecast'
    });

    if (!data.current || !data.hourly || !data.daily) {
      throw new WeatherApiError('Forecast payload is missing expected nested weather sections.', {
        code: 'SCHEMA_ERROR',
        title: 'Incomplete Weather Payload',
        endpoint: url,
        detail: 'Missing one of: current, hourly, daily'
      });
    }

    return data;
  }

  /**
   * Fetches real-time air quality & UV metrics for given coordinates.
   * @param {number} latitude
   * @param {number} longitude
   * @param {object} [options]
   * @returns {Promise<object>}
   */
  async function fetchAirQuality(latitude, longitude, options = {}) {
    const params = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      current: 'european_aqi,us_aqi,pm2_5,pm10,uv_index',
      timezone: 'auto'
    });
    const url = `${ENDPOINTS.airQuality}?${params.toString()}`;
    return fetchJson(url, {
      ...options,
      label: 'Air Quality & UV'
    });
  }

  /**
   * Concurrently fetches Forecast (required) and Air Quality (optional enrichment)
   * using Promise.allSettled for graceful degradation.
   *
   * @param {{ latitude: number, longitude: number }} location
   * @param {object} [options]
   * @returns {Promise<{ forecastRaw: object, airQualityRaw: object|null, warnings: string[] }>}
   */
  async function fetchWeatherBundle(location, options = {}) {
    const [forecastResult, airQualityResult] = await Promise.allSettled([
      fetchForecast(location.latitude, location.longitude, options),
      fetchAirQuality(location.latitude, location.longitude, options)
    ]);

    if (forecastResult.status === 'rejected') {
      throw forecastResult.reason;
    }

    const warnings = [];
    let airQualityRaw = null;

    if (airQualityResult.status === 'fulfilled') {
      airQualityRaw = airQualityResult.value;
    } else if (airQualityResult.reason && airQualityResult.reason.code !== 'ABORTED') {
      warnings.push(`Air Quality telemetry temporarily unavailable (${airQualityResult.reason.code}).`);
    }

    return {
      forecastRaw: forecastResult.value,
      airQualityRaw,
      warnings
    };
  }

  /**
   * Runs controlled fetchJson simulations for testing all error handling paths.
   * @param {'network'|'timeout'|'notFound'|'malformed'} kind
   * @param {{ onTelemetry?: Function }} [options]
   */
  async function simulateErrorScenario(kind, options = {}) {
    switch (kind) {
      case 'network': {
        const fakeFetch = async () => {
          throw new TypeError('Failed to fetch (simulated DNS/network failure)');
        };
        return fetchJson('https://api.open-meteo.com/v1/forecast?simulated=network', {
          fetchImpl: fakeFetch,
          label: 'Simulated Network Failure',
          onTelemetry: options.onTelemetry
        });
      }
      case 'timeout': {
        const hangingFetch = (_url, init) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => {
              const abortErr = new Error('The operation was aborted.');
              abortErr.name = 'AbortError';
              reject(abortErr);
            });
          });
        return fetchJson('https://api.open-meteo.com/v1/forecast?simulated=timeout', {
          fetchImpl: hangingFetch,
          timeoutMs: 250,
          label: 'Simulated Timeout (250ms)',
          onTelemetry: options.onTelemetry
        });
      }
      case 'notFound': {
        const notFoundFetch = async () =>
          new Response(JSON.stringify({ error: true, reason: 'No matching city found for "Atlantis-404"' }), {
            status: 404,
            statusText: 'Not Found',
            headers: { 'Content-Type': 'application/json' }
          });
        return fetchJson('https://geocoding-api.open-meteo.com/v1/search?name=Atlantis-404', {
          fetchImpl: notFoundFetch,
          label: 'Simulated HTTP 404',
          onTelemetry: options.onTelemetry
        });
      }
      case 'malformed': {
        const badJsonFetch = async () =>
          new Response('{ "current": { "temperature_2m": INVALID_TOKEN }', {
            status: 200,
            statusText: 'OK',
            headers: { 'Content-Type': 'application/json' }
          });
        return fetchJson('https://api.open-meteo.com/v1/forecast?simulated=malformed-json', {
          fetchImpl: badJsonFetch,
          label: 'Simulated Malformed JSON',
          onTelemetry: options.onTelemetry
        });
      }
      default:
        throw new WeatherApiError(`Unknown simulation scenario: ${kind}`, {
          code: 'VALIDATION_ERROR',
          title: 'Invalid Simulation'
        });
    }
  }

  const exportsObj = {
    ENDPOINTS,
    DEFAULT_TIMEOUT_MS,
    WeatherApiError,
    fetchJson,
    searchCities,
    geocodeCity,
    reverseGeocode,
    fetchForecast,
    fetchAirQuality,
    fetchWeatherBundle,
    simulateErrorScenario
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exportsObj;
  }
  root.WeatherApp = root.WeatherApp || {};
  root.WeatherApp.api = exportsObj;
})(typeof globalThis !== 'undefined' ? globalThis : window);

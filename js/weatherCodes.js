/**
 * WMO weather interpretation codes, wind bearing helpers,
 * air-quality/UV bands, and crisp inline SVG weather icons.
 */
(function (root) {
  'use strict';

  const WMO_CODE_MAP = Object.freeze({
    0: { label: 'Clear Sky', category: 'clear', icon: 'clear' },
    1: { label: 'Mainly Clear', category: 'clear', icon: 'partly-cloudy' },
    2: { label: 'Partly Cloudy', category: 'cloudy', icon: 'partly-cloudy' },
    3: { label: 'Overcast', category: 'cloudy', icon: 'cloudy' },
    45: { label: 'Fog', category: 'cloudy', icon: 'fog' },
    48: { label: 'Depositing Rime Fog', category: 'cloudy', icon: 'fog' },
    51: { label: 'Light Drizzle', category: 'rain', icon: 'drizzle' },
    53: { label: 'Moderate Drizzle', category: 'rain', icon: 'drizzle' },
    55: { label: 'Dense Drizzle', category: 'rain', icon: 'rain' },
    56: { label: 'Light Freezing Drizzle', category: 'snow', icon: 'sleet' },
    57: { label: 'Dense Freezing Drizzle', category: 'snow', icon: 'sleet' },
    61: { label: 'Slight Rain', category: 'rain', icon: 'rain' },
    63: { label: 'Moderate Rain', category: 'rain', icon: 'rain' },
    65: { label: 'Heavy Rain', category: 'rain', icon: 'heavy-rain' },
    66: { label: 'Light Freezing Rain', category: 'snow', icon: 'sleet' },
    67: { label: 'Heavy Freezing Rain', category: 'snow', icon: 'sleet' },
    71: { label: 'Slight Snowfall', category: 'snow', icon: 'snow' },
    73: { label: 'Moderate Snowfall', category: 'snow', icon: 'snow' },
    75: { label: 'Heavy Snowfall', category: 'snow', icon: 'snow' },
    77: { label: 'Snow Grains', category: 'snow', icon: 'snow' },
    80: { label: 'Slight Rain Showers', category: 'rain', icon: 'rain' },
    81: { label: 'Moderate Rain Showers', category: 'rain', icon: 'heavy-rain' },
    82: { label: 'Violent Rain Showers', category: 'rain', icon: 'heavy-rain' },
    85: { label: 'Slight Snow Showers', category: 'snow', icon: 'snow' },
    86: { label: 'Heavy Snow Showers', category: 'snow', icon: 'snow' },
    95: { label: 'Thunderstorm', category: 'rain', icon: 'storm' },
    96: { label: 'Thunderstorm & Slight Hail', category: 'rain', icon: 'storm' },
    99: { label: 'Thunderstorm & Heavy Hail', category: 'rain', icon: 'storm' }
  });

  const COMPASS_POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

  /**
   * Resolves a numeric WMO weather code into display metadata.
   * @param {number} code
   * @returns {{ code: number, label: string, category: string, icon: string }}
   */
  function getWeatherMeta(code) {
    const numeric = Number(code);
    const entry = WMO_CODE_MAP[numeric];
    if (!entry) {
      return {
        code: Number.isFinite(numeric) ? numeric : -1,
        label: 'Unknown Conditions',
        category: 'cloudy',
        icon: 'cloudy'
      };
    }
    return { code: numeric, ...entry };
  }

  /**
   * Converts wind azimuth degrees (0-360) into 16-point compass cardinal.
   * @param {number|null|undefined} degrees
   * @returns {string}
   */
  function degreesToCardinal(degrees) {
    if (degrees === null || degrees === undefined || !Number.isFinite(Number(degrees))) {
      return '—';
    }
    const normalized = ((Number(degrees) % 360) + 360) % 360;
    const index = Math.round(normalized / 22.5) % 16;
    return COMPASS_POINTS[index];
  }

  /**
   * Classifies US AQI numeric score into human-readable category & CSS tone.
   * @param {number|null|undefined} aqi
   * @returns {{ label: string, tone: string }}
   */
  function classifyUsAqi(aqi) {
    if (aqi === null || aqi === undefined || !Number.isFinite(Number(aqi))) {
      return { label: 'Unavailable', tone: '' };
    }
    const val = Number(aqi);
    if (val <= 50) return { label: 'Good', tone: 'quality-good' };
    if (val <= 100) return { label: 'Moderate', tone: 'quality-moderate' };
    if (val <= 150) return { label: 'Sensitive', tone: 'quality-sensitive' };
    return { label: 'Unhealthy', tone: 'quality-unhealthy' };
  }

  /**
   * Classifies UV Index numeric value into risk band.
   * @param {number|null|undefined} uv
   * @returns {string}
   */
  function classifyUvIndex(uv) {
    if (uv === null || uv === undefined || !Number.isFinite(Number(uv))) {
      return '—';
    }
    const val = Number(uv);
    if (val < 3) return `${val.toFixed(1)} (Low)`;
    if (val < 6) return `${val.toFixed(1)} (Moderate)`;
    if (val < 8) return `${val.toFixed(1)} (High)`;
    if (val < 11) return `${val.toFixed(1)} (Very High)`;
    return `${val.toFixed(1)} (Extreme)`;
  }

  /**
   * Returns a crisp inline SVG weather icon for a WMO code and day/night flag.
   * @param {number} code
   * @param {boolean} isDay
   * @returns {string}
   */
  function getWeatherIconSvg(code, isDay = true) {
    const meta = getWeatherMeta(code);
    const sun = `
      <circle cx="32" cy="32" r="12" fill="#FBBF24" />
      <g stroke="#FCD34D" stroke-width="3" stroke-linecap="round">
        <line x1="32" y1="8" x2="32" y2="14" />
        <line x1="32" y1="50" x2="32" y2="56" />
        <line x1="8" y1="32" x2="14" y2="32" />
        <line x1="50" y1="32" x2="56" y2="32" />
        <line x1="15" y1="15" x2="19.5" y2="19.5" />
        <line x1="44.5" y1="44.5" x2="49" y2="49" />
        <line x1="49" y1="15" x2="44.5" y2="19.5" />
        <line x1="19.5" y1="44.5" x2="15" y2="49" />
      </g>`;
    const moon = `
      <path d="M40.5 18.5A14 14 0 1 0 46 39.2 11.5 11.5 0 0 1 40.5 18.5Z" fill="#E2E8F0" />
      <circle cx="46" cy="18" r="1.8" fill="#BAE6FD" />
      <circle cx="51" cy="25" r="1.2" fill="#BAE6FD" />`;
    const cloudBase = `
      <path d="M21 47h24a9 9 0 0 0 1.4-17.9A12 12 0 0 0 23.2 26 9.5 9.5 0 0 0 21 47Z"
        fill="#E2E8F0" stroke="#CBD5E1" stroke-width="1.5" stroke-linejoin="round" />`;
    const darkCloud = `
      <path d="M20 45h25a8.5 8.5 0 0 0 1.3-16.9A11.5 11.5 0 0 0 23.5 25a9 9 0 0 0-3.5 20Z"
        fill="#94A3B8" stroke="#CBD5E1" stroke-width="1.3" stroke-linejoin="round" />`;

    switch (meta.icon) {
      case 'clear':
        return `<svg viewBox="0 0 64 64" fill="none">${isDay ? sun : moon}</svg>`;
      case 'partly-cloudy':
        return `<svg viewBox="0 0 64 64" fill="none">
          <g transform="translate(-6,-5) scale(0.82)">${isDay ? sun : moon}</g>
          ${cloudBase}
        </svg>`;
      case 'cloudy':
        return `<svg viewBox="0 0 64 64" fill="none">
          <path d="M26 39h21a7.5 7.5 0 0 0 1-14.9A10 10 0 0 0 28.5 21 8 8 0 0 0 26 39Z" fill="#94A3B8" opacity="0.7" />
          ${cloudBase}
        </svg>`;
      case 'fog':
        return `<svg viewBox="0 0 64 64" fill="none">
          <g transform="translate(0,-6)">${darkCloud}</g>
          <g stroke="#CBD5E1" stroke-width="3" stroke-linecap="round" opacity="0.85">
            <line x1="16" y1="45" x2="48" y2="45" />
            <line x1="20" y1="52" x2="44" y2="52" />
          </g>
        </svg>`;
      case 'drizzle':
      case 'rain':
        return `<svg viewBox="0 0 64 64" fill="none">
          <g transform="translate(0,-5)">${darkCloud}</g>
          <g stroke="#38BDF8" stroke-width="3" stroke-linecap="round">
            <line x1="24" y1="46" x2="21" y2="54" />
            <line x1="34" y1="46" x2="31" y2="54" />
            <line x1="44" y1="46" x2="41" y2="54" />
          </g>
        </svg>`;
      case 'heavy-rain':
        return `<svg viewBox="0 0 64 64" fill="none">
          <g transform="translate(0,-6)">${darkCloud}</g>
          <g stroke="#0EA5E9" stroke-width="3" stroke-linecap="round">
            <line x1="21" y1="44" x2="17" y2="55" />
            <line x1="29" y1="44" x2="25" y2="55" />
            <line x1="37" y1="44" x2="33" y2="55" />
            <line x1="45" y1="44" x2="41" y2="55" />
          </g>
        </svg>`;
      case 'snow':
      case 'sleet':
        return `<svg viewBox="0 0 64 64" fill="none">
          <g transform="translate(0,-5)">${cloudBase}</g>
          <g fill="#E0F2FE">
            <circle cx="23" cy="50" r="2.6" />
            <circle cx="33" cy="54" r="2.6" />
            <circle cx="43" cy="50" r="2.6" />
          </g>
        </svg>`;
      case 'storm':
        return `<svg viewBox="0 0 64 64" fill="none">
          <g transform="translate(0,-6)">${darkCloud}</g>
          <polygon points="34,40 26,51 32,51 29,59 41,47 35,47" fill="#FBBF24" />
          <line x1="21" y1="45" x2="18" y2="53" stroke="#38BDF8" stroke-width="2.5" stroke-linecap="round" />
          <line x1="46" y1="45" x2="43" y2="53" stroke="#38BDF8" stroke-width="2.5" stroke-linecap="round" />
        </svg>`;
      default:
        return `<svg viewBox="0 0 64 64" fill="none">${cloudBase}</svg>`;
    }
  }

  const exportsObj = {
    WMO_CODE_MAP,
    getWeatherMeta,
    degreesToCardinal,
    classifyUsAqi,
    classifyUvIndex,
    getWeatherIconSvg
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exportsObj;
  }
  root.WeatherApp = root.WeatherApp || {};
  root.WeatherApp.weatherCodes = exportsObj;
})(typeof globalThis !== 'undefined' ? globalThis : window);

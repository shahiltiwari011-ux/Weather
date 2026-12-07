/**
 * Nested JSON Parser & Normalizer
 * Transforms raw nested Open-Meteo Geocoding, Forecast, and Air Quality JSON payloads
 * into a clean, null-safe dashboard view model.
 */
(function (root) {
  'use strict';

  const weatherCodes =
    typeof module !== 'undefined' && module.exports
      ? require('./weatherCodes.js')
      : root.WeatherApp.weatherCodes;

  /**
   * Parses a wall-clock ISO timestamp string ("2026-12-07T08:15" or "2026-12-07")
   * without shifting across browser local timezones.
   * @param {string|null|undefined} isoStr
   * @returns {{ year: number, month: number, day: number, hour: number, minute: number, dateKey: string, hourKey: string }|null}
   */
  function parseWallIso(isoStr) {
    if (typeof isoStr !== 'string') return null;
    const match = isoStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = match[4] !== undefined ? Number(match[4]) : 0;
    const minute = match[5] !== undefined ? Number(match[5]) : 0;
    const pad = (n) => String(n).padStart(2, '0');
    return {
      year,
      month,
      day,
      hour,
      minute,
      dateKey: `${year}-${pad(month)}-${pad(day)}`,
      hourKey: `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:00`
    };
  }

  /**
   * Formats wall-clock ISO time as 12h/24h string, e.g. "07:12" or "2 PM".
   * @param {string|null|undefined} isoStr
   * @param {{ compactHour?: boolean }} [opts]
   * @returns {string}
   */
  function formatWallTime(isoStr, opts = {}) {
    const parsed = parseWallIso(isoStr);
    if (!parsed) return '—';
    const hour12 = parsed.hour % 12 || 12;
    const period = parsed.hour >= 12 ? 'PM' : 'AM';
    if (opts.compactHour) {
      return `${hour12} ${period}`;
    }
    const mm = String(parsed.minute).padStart(2, '0');
    return `${hour12}:${mm} ${period}`;
  }

  /**
   * Formats a YYYY-MM-DD date string into weekday label ("Today", "Tomorrow", "Wed").
   * @param {string} dateStr
   * @param {number} index
   * @returns {{ dayName: string, shortDate: string }}
   */
  function formatDayLabel(dateStr, index) {
    const parsed = parseWallIso(dateStr);
    if (!parsed) return { dayName: '—', shortDate: '' };
    const utcDate = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day));
    const shortDate = utcDate.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC'
    });
    if (index === 0) return { dayName: 'Today', shortDate };
    if (index === 1) return { dayName: 'Tomorrow', shortDate };
    const weekday = utcDate.toLocaleDateString('en-US', {
      weekday: 'short',
      timeZone: 'UTC'
    });
    return { dayName: weekday, shortDate };
  }

  /**
   * Computes normalized sun progress (0..1) between sunrise and sunset in target local wall time.
   * @param {string} currentIso
   * @param {string} sunriseIso
   * @param {string} sunsetIso
   * @returns {number|null}
   */
  function computeDaylightProgress(currentIso, sunriseIso, sunsetIso) {
    const cur = parseWallIso(currentIso);
    const rise = parseWallIso(sunriseIso);
    const set = parseWallIso(sunsetIso);
    if (!cur || !rise || !set) return null;

    const toMinutes = (p) => p.hour * 60 + p.minute;
    const curMin = toMinutes(cur);
    const riseMin = toMinutes(rise);
    const setMin = toMinutes(set);
    if (setMin <= riseMin) return null;
    if (curMin <= riseMin) return 0;
    if (curMin >= setMin) return 1;
    return (curMin - riseMin) / (setMin - riseMin);
  }

  /**
   * Safely reads a numeric entry at index i of an array.
   * @param {Array} arr
   * @param {number} idx
   * @returns {number|null}
   */
  function numAt(arr, idx) {
    if (!Array.isArray(arr) || idx < 0 || idx >= arr.length) return null;
    const val = arr[idx];
    if (val === null || val === undefined || val === '') return null;
    const num = Number(val);
    return Number.isFinite(num) ? num : null;
  }

  /**
   * Safely reads a number or returns null.
   * @param {unknown} val
   * @returns {number|null}
   */
  function safeNum(val) {
    if (val === null || val === undefined || val === '') return null;
    const num = Number(val);
    return Number.isFinite(num) ? num : null;
  }

  /**
   * Formats a numeric location result from Open-Meteo Geocoding API into a concise label.
   * @param {object} item
   * @returns {{ title: string, subtitle: string, coordsText: string }}
   */
  function formatGeocodingSuggestion(item) {
    const regionParts = [item.admin1, item.country].filter(Boolean);
    const lat = Number(item.latitude);
    const lon = Number(item.longitude);
    const coordsText =
      Number.isFinite(lat) && Number.isFinite(lon)
        ? `${lat.toFixed(2)}°, ${lon.toFixed(2)}°`
        : '';
    return {
      title: item.name || 'Unknown City',
      subtitle: regionParts.join(', ') || item.country_code || '',
      coordsText
    };
  }

  /**
   * Parses and normalizes complex nested JSON responses into a dashboard view model.
   *
   * @param {{
   *   location: object,
   *   forecastRaw: object,
   *   airQualityRaw?: object|null,
   *   unitSystem?: 'metric'|'imperial'
   * }} input
   * @returns {object}
   */
  function parseDashboardData(input) {
    if (!input || !input.forecastRaw || typeof input.forecastRaw !== 'object') {
      throw new Error('Cannot parse weather dashboard: forecastRaw object is required.');
    }

    const { location = {}, forecastRaw, airQualityRaw = null, unitSystem = 'metric' } = input;
    const current = forecastRaw.current || {};
    const currentUnits = forecastRaw.current_units || {};
    const hourlyRaw = forecastRaw.hourly || {};
    const hourlyUnits = forecastRaw.hourly_units || {};
    const dailyRaw = forecastRaw.daily || {};
    const dailyUnits = forecastRaw.daily_units || {};

    const currentTimeIso = current.time || '';
    const currentHourObj = parseWallIso(currentTimeIso);
    const currentHourKey = currentHourObj ? currentHourObj.hourKey : null;

    // Parse hourly parallel nested arrays
    const hourlyTimes = Array.isArray(hourlyRaw.time) ? hourlyRaw.time : [];
    let startIndex = 0;
    if (currentHourKey) {
      const matchedIdx = hourlyTimes.findIndex((t) => t === currentHourKey || t >= currentHourKey);
      if (matchedIdx !== -1) {
        startIndex = matchedIdx;
      }
    }

    const currentDewPoint = numAt(hourlyRaw.dew_point_2m, startIndex);

    const hourly = [];
    const sliceEnd = Math.min(hourlyTimes.length, startIndex + 24);
    for (let i = startIndex; i < sliceEnd; i += 1) {
      const wCode = numAt(hourlyRaw.weather_code, i);
      const isHourDay = numAt(hourlyRaw.is_day, i);
      hourly.push({
        isoTime: hourlyTimes[i],
        label: i === startIndex ? 'Now' : formatWallTime(hourlyTimes[i], { compactHour: true }),
        isNow: i === startIndex,
        temperature: numAt(hourlyRaw.temperature_2m, i),
        humidity: numAt(hourlyRaw.relative_humidity_2m, i),
        dewPoint: numAt(hourlyRaw.dew_point_2m, i),
        precipProbability: numAt(hourlyRaw.precipitation_probability, i),
        windSpeed: numAt(hourlyRaw.wind_speed_10m, i),
        isDay: isHourDay === null ? true : isHourDay === 1,
        weatherCode: wCode,
        weatherMeta: weatherCodes.getWeatherMeta(wCode)
      });
    }

    // Parse 7-day daily parallel nested arrays
    const dailyTimes = Array.isArray(dailyRaw.time) ? dailyRaw.time : [];
    const rawDailyRows = [];
    let weekMin = Infinity;
    let weekMax = -Infinity;

    for (let i = 0; i < dailyTimes.length; i += 1) {
      const tMin = numAt(dailyRaw.temperature_2m_min, i);
      const tMax = numAt(dailyRaw.temperature_2m_max, i);
      if (tMin !== null && tMin < weekMin) weekMin = tMin;
      if (tMax !== null && tMax > weekMax) weekMax = tMax;

      const wCode = numAt(dailyRaw.weather_code, i);
      const { dayName, shortDate } = formatDayLabel(dailyTimes[i], i);

      rawDailyRows.push({
        date: dailyTimes[i],
        dayName,
        shortDate,
        weatherCode: wCode,
        weatherMeta: weatherCodes.getWeatherMeta(wCode),
        tempMin: tMin,
        tempMax: tMax,
        sunrise: Array.isArray(dailyRaw.sunrise) ? dailyRaw.sunrise[i] || null : null,
        sunset: Array.isArray(dailyRaw.sunset) ? dailyRaw.sunset[i] || null : null,
        uvIndexMax: numAt(dailyRaw.uv_index_max, i),
        precipProbMax: numAt(dailyRaw.precipitation_probability_max, i),
        windSpeedMax: numAt(dailyRaw.wind_speed_10m_max, i)
      });
    }

    const tempSpan = Number.isFinite(weekMin) && Number.isFinite(weekMax) && weekMax > weekMin
      ? weekMax - weekMin
      : 1;

    const daily = rawDailyRows.map((row) => {
      const rangeStartPct =
        row.tempMin !== null && Number.isFinite(weekMin)
          ? Math.max(0, Math.min(100, ((row.tempMin - weekMin) / tempSpan) * 100))
          : 0;
      const rangeEndPct =
        row.tempMax !== null && Number.isFinite(weekMin)
          ? Math.max(rangeStartPct + 6, Math.min(100, ((row.tempMax - weekMin) / tempSpan) * 100))
          : 100;

      return {
        ...row,
        rangeStartPct: Number(rangeStartPct.toFixed(1)),
        rangeWidthPct: Number(Math.max(6, rangeEndPct - rangeStartPct).toFixed(1))
      };
    });

    const todayRow = daily[0] || {};
    const currentWeatherCode = safeNum(current.weather_code);
    const currentIsDay = safeNum(current.is_day) !== 0;
    const currentWeatherMeta = weatherCodes.getWeatherMeta(currentWeatherCode);
    const windDeg = safeNum(current.wind_direction_10m);

    // Parse nested Air Quality object if available
    const aqCurrent = airQualityRaw && airQualityRaw.current ? airQualityRaw.current : null;
    const aqUnits = airQualityRaw && airQualityRaw.current_units ? airQualityRaw.current_units : {};
    const usAqi = aqCurrent ? safeNum(aqCurrent.us_aqi) : null;
    const euAqi = aqCurrent ? safeNum(aqCurrent.european_aqi) : null;
    const pm25 = aqCurrent ? safeNum(aqCurrent.pm2_5) : null;
    const pm10 = aqCurrent ? safeNum(aqCurrent.pm10) : null;
    const currentUv = aqCurrent && aqCurrent.uv_index !== undefined
      ? safeNum(aqCurrent.uv_index)
      : todayRow.uvIndexMax ?? null;

    const elevation =
      safeNum(location.elevation) !== null
        ? safeNum(location.elevation)
        : safeNum(forecastRaw.elevation);

    return {
      unitSystem,
      location: {
        name: location.name || 'Selected Location',
        admin1: location.admin1 || '',
        country: location.country || '',
        countryCode: location.country_code || '',
        latitude: safeNum(forecastRaw.latitude) ?? safeNum(location.latitude),
        longitude: safeNum(forecastRaw.longitude) ?? safeNum(location.longitude),
        elevation,
        population: safeNum(location.population),
        postcodes: Array.isArray(location.postcodes) ? location.postcodes.slice(0, 3) : [],
        timezone: forecastRaw.timezone || location.timezone || 'UTC',
        timezoneAbbr: forecastRaw.timezone_abbreviation || ''
      },
      units: {
        temperature: currentUnits.temperature_2m || (unitSystem === 'imperial' ? '°F' : '°C'),
        humidity: currentUnits.relative_humidity_2m || '%',
        windSpeed: currentUnits.wind_speed_10m || (unitSystem === 'imperial' ? 'mph' : 'km/h'),
        precipitation: currentUnits.precipitation || (unitSystem === 'imperial' ? 'inch' : 'mm'),
        pressure: currentUnits.pressure_msl || 'hPa',
        cloudCover: currentUnits.cloud_cover || '%',
        dewPoint: hourlyUnits.dew_point_2m || currentUnits.temperature_2m || (unitSystem === 'imperial' ? '°F' : '°C'),
        pm25: aqUnits.pm2_5 || 'µg/m³'
      },
      current: {
        timeIso: currentTimeIso,
        timeFormatted: formatWallTime(currentTimeIso),
        isDay: currentIsDay,
        temperature: safeNum(current.temperature_2m),
        apparentTemperature: safeNum(current.apparent_temperature),
        humidity: safeNum(current.relative_humidity_2m),
        dewPoint: currentDewPoint,
        windSpeed: safeNum(current.wind_speed_10m),
        windGusts: safeNum(current.wind_gusts_10m),
        windDirectionDeg: windDeg,
        windCardinal: weatherCodes.degreesToCardinal(windDeg),
        pressureMsl: safeNum(current.pressure_msl),
        surfacePressure: safeNum(current.surface_pressure),
        cloudCover: safeNum(current.cloud_cover),
        precipitation: safeNum(current.precipitation),
        weatherCode: currentWeatherCode,
        weatherMeta: currentWeatherMeta,
        todayHigh: todayRow.tempMax ?? null,
        todayLow: todayRow.tempMin ?? null,
        precipChanceToday: todayRow.precipProbMax ?? null,
        sunriseIso: todayRow.sunrise || null,
        sunsetIso: todayRow.sunset || null,
        sunriseFormatted: formatWallTime(todayRow.sunrise),
        sunsetFormatted: formatWallTime(todayRow.sunset),
        daylightProgress: computeDaylightProgress(currentTimeIso, todayRow.sunrise, todayRow.sunset)
      },
      airQuality: {
        available: aqCurrent !== null,
        usAqi,
        europeanAqi: euAqi,
        pm25,
        pm10,
        uvIndex: currentUv,
        uvLabel: weatherCodes.classifyUvIndex(currentUv),
        rating: weatherCodes.classifyUsAqi(usAqi)
      },
      hourly,
      daily,
      meta: {
        weekMin: Number.isFinite(weekMin) ? weekMin : null,
        weekMax: Number.isFinite(weekMax) ? weekMax : null,
        dailyUnits
      }
    };
  }

  const exportsObj = {
    parseWallIso,
    formatWallTime,
    formatDayLabel,
    computeDaylightProgress,
    formatGeocodingSuggestion,
    parseDashboardData
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exportsObj;
  }
  root.WeatherApp = root.WeatherApp || {};
  root.WeatherApp.parser = exportsObj;
})(typeof globalThis !== 'undefined' ? globalThis : window);

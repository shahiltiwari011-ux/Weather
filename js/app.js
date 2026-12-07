/**
 * Atmosphere Weather Dashboard Controller
 * Coordinates async Fetch workflows, live search & disambiguation,
 * dynamic DOM rendering, SVG visualizations, localStorage persistence, and API diagnostics.
 */
(function () {
  'use strict';

  const { weatherCodes, api, parser } = window.WeatherApp;

  const STORAGE_KEYS = {
    unitSystem: 'atmosphere_unit_system_v1',
    favorites: 'atmosphere_favorites_v1',
    lastCity: 'atmosphere_last_city_v1'
  };

  const DEFAULT_CITIES = [
    { name: 'New York', country: 'United States', country_code: 'US', admin1: 'New York', latitude: 40.7143, longitude: -74.006, elevation: 10 },
    { name: 'London', country: 'United Kingdom', country_code: 'GB', admin1: 'England', latitude: 51.5085, longitude: -0.1257, elevation: 25 },
    { name: 'Tokyo', country: 'Japan', country_code: 'JP', admin1: 'Tokyo', latitude: 35.6895, longitude: 139.6917, elevation: 40 },
    { name: 'Bengaluru', country: 'India', country_code: 'IN', admin1: 'Karnataka', latitude: 12.9719, longitude: 77.5937, elevation: 920 },
    { name: 'Sydney', country: 'Australia', country_code: 'AU', admin1: 'New South Wales', latitude: -33.8679, longitude: 151.2073, elevation: 19 }
  ];

  const state = {
    unitSystem: loadFromStorage(STORAGE_KEYS.unitSystem, 'metric'),
    favorites: loadFromStorage(STORAGE_KEYS.favorites, []),
    currentLocation: loadFromStorage(STORAGE_KEYS.lastCity, DEFAULT_CITIES[0]),
    viewModel: null,
    rawPayloads: {
      geocoding: null,
      forecast: null,
      airQuality: null
    },
    requestLog: [],
    activeTab: 'parsed',
    inspectorOpen: false,
    suggestions: [],
    activeSuggestionIdx: -1,
    activeWeatherController: null,
    activeSuggestController: null,
    suggestTimer: null,
    clockTimer: null,
    lastFailedAction: null
  };

  // DOM Element References
  const el = {
    body: document.body,
    statusPill: document.getElementById('network-status-pill'),
    searchForm: document.getElementById('city-search-form'),
    searchInput: document.getElementById('city-search-input'),
    clearSearchBtn: document.getElementById('clear-search-btn'),
    suggestionsList: document.getElementById('city-suggestions'),
    geolocateBtn: document.getElementById('geolocate-btn'),
    unitMetricBtn: document.getElementById('unit-metric-btn'),
    unitImperialBtn: document.getElementById('unit-imperial-btn'),
    toggleInspectorBtn: document.getElementById('toggle-inspector-btn'),
    cityChipsList: document.getElementById('city-chips-list'),
    errorBanner: document.getElementById('error-banner'),
    errorBadge: document.getElementById('error-type-badge'),
    errorTitle: document.getElementById('error-title'),
    errorMessage: document.getElementById('error-message'),
    errorDetail: document.getElementById('error-detail'),
    errorRetryBtn: document.getElementById('error-retry-btn'),
    errorDismissBtn: document.getElementById('error-dismiss-btn'),
    partialWarning: document.getElementById('partial-warning'),
    partialWarningText: document.getElementById('partial-warning-text'),
    partialWarningClose: document.getElementById('partial-warning-close'),
    dashboardMain: document.getElementById('dashboard-main'),
    loadingOverlay: document.getElementById('loading-overlay'),
    weatherContent: document.getElementById('weather-content'),

    locationName: document.getElementById('location-name'),
    countryBadge: document.getElementById('location-country-badge'),
    pinCityBtn: document.getElementById('pin-city-btn'),
    locationMeta: document.getElementById('location-meta'),
    localDatetime: document.getElementById('local-datetime'),
    lastUpdated: document.getElementById('last-updated'),
    refreshBtn: document.getElementById('refresh-weather-btn'),
    heroIcon: document.getElementById('hero-weather-icon'),
    currentTemp: document.getElementById('current-temp'),
    currentCondition: document.getElementById('current-condition'),
    feelsLike: document.getElementById('feels-like'),
    todayHighLow: document.getElementById('today-high-low'),
    precipChance: document.getElementById('precip-chance'),

    metricHumidity: document.getElementById('metric-humidity'),
    humidityBar: document.getElementById('humidity-bar'),
    metricDewpoint: document.getElementById('metric-dewpoint'),
    metricWind: document.getElementById('metric-wind'),
    metricWindGusts: document.getElementById('metric-wind-gusts'),
    windArrow: document.getElementById('wind-arrow'),
    windDirLabel: document.getElementById('wind-dir-label'),
    metricPressure: document.getElementById('metric-pressure'),
    metricPressureSurface: document.getElementById('metric-pressure-surface'),
    metricCloudCover: document.getElementById('metric-cloud-cover'),
    cloudBar: document.getElementById('cloud-bar'),
    metricPrecip: document.getElementById('metric-precip'),
    metricAqi: document.getElementById('metric-aqi'),
    metricAqiBadge: document.getElementById('metric-aqi-badge'),
    metricAqiDetail: document.getElementById('metric-aqi-detail'),
    solarArcWrap: document.getElementById('solar-arc-wrap'),
    sunriseTime: document.getElementById('sunrise-time'),
    sunsetTime: document.getElementById('sunset-time'),

    hourlyChartContainer: document.getElementById('hourly-chart-container'),
    hourlyList: document.getElementById('hourly-list'),
    timezonePill: document.getElementById('timezone-pill'),
    dailyList: document.getElementById('daily-list'),

    inspectorDrawer: document.getElementById('inspector-drawer'),
    closeInspectorBtn: document.getElementById('close-inspector-btn'),
    requestCount: document.getElementById('request-count'),
    inspectorCode: document.getElementById('inspector-code')
  };

  function loadFromStorage(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveToStorage(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }

  function formatNumber(val, decimals = 0) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
    return Number(val).toFixed(decimals);
  }

  function sameLocation(a, b) {
    if (!a || !b) return false;
    return (
      Math.abs(Number(a.latitude) - Number(b.latitude)) < 0.02 &&
      Math.abs(Number(a.longitude) - Number(b.longitude)) < 0.02
    );
  }

  function isLocationPinned(location) {
    return state.favorites.some((fav) => sameLocation(fav, location));
  }

  /**
   * Records API request telemetry for the Network Log inspector.
   */
  function recordTelemetry(entry) {
    state.requestLog.unshift(entry);
    if (state.requestLog.length > 25) {
      state.requestLog.pop();
    }
    el.requestCount.textContent = String(state.requestLog.length);
    if (state.inspectorOpen && state.activeTab === 'requests') {
      renderInspectorContent();
    }
  }

  /**
   * Updates the top connection status badge.
   */
  function setNetworkStatus(mode, text) {
    el.statusPill.classList.remove('status-online', 'status-loading', 'status-offline', 'status-error');
    el.statusPill.classList.add(`status-${mode}`);
    const labelEl = el.statusPill.querySelector('.status-text');
    if (labelEl) {
      labelEl.textContent = text;
    }
  }

  /**
   * Toggles loading skeleton & aria-busy status.
   */
  function setLoading(isLoading) {
    el.dashboardMain.setAttribute('aria-busy', isLoading ? 'true' : 'false');
    el.refreshBtn.classList.toggle('spinning', isLoading);
    if (isLoading) {
      setNetworkStatus('loading', 'Fetching...');
      if (!state.viewModel) {
        el.loadingOverlay.classList.remove('hidden');
        el.weatherContent.classList.add('hidden');
      }
    } else {
      el.loadingOverlay.classList.add('hidden');
      el.weatherContent.classList.remove('hidden');
      if (navigator.onLine === false) {
        setNetworkStatus('offline', 'Offline');
      } else {
        setNetworkStatus('online', 'Live API');
      }
    }
  }

  function hideErrorBanner() {
    el.errorBanner.classList.add('hidden');
  }

  function showErrorBanner(err, retryAction) {
    state.lastFailedAction = retryAction || (() => loadWeatherForLocation(state.currentLocation));
    const code = err && err.code ? err.code : 'API_ERROR';
    const title = err && err.title ? err.title : 'Weather Request Failed';
    const message = err && err.message ? err.message : 'An unexpected error occurred while fetching weather data.';
    const detail = err && (err.detail || err.endpoint)
      ? [err.status ? `HTTP ${err.status}` : '', err.detail || '', err.endpoint ? `Endpoint: ${err.endpoint}` : '']
          .filter(Boolean)
          .join(' · ')
      : '';

    el.errorBadge.textContent = code;
    el.errorTitle.textContent = title;
    el.errorMessage.textContent = message;
    el.errorDetail.textContent = detail;
    el.errorDetail.classList.toggle('hidden', !detail);
    el.errorRetryBtn.classList.toggle('hidden', err && err.retryable === false);

    el.errorBanner.classList.remove('hidden');
    setNetworkStatus(code === 'OFFLINE_ERROR' ? 'offline' : 'error', code === 'OFFLINE_ERROR' ? 'Offline' : 'Error');
  }

  function showPartialWarnings(warnings) {
    if (!warnings || warnings.length === 0) {
      el.partialWarning.classList.add('hidden');
      return;
    }
    el.partialWarningText.textContent = warnings.join(' ');
    el.partialWarning.classList.remove('hidden');
  }

  /**
   * Core async workflow: fetches Forecast + Air Quality concurrently using Fetch & async/await,
   * parses nested JSON payloads, and updates the dashboard UI.
   */
  async function loadWeatherForLocation(location) {
    if (!location) return;

    if (state.activeWeatherController) {
      state.activeWeatherController.abort();
    }
    const controller = new AbortController();
    state.activeWeatherController = controller;

    hideErrorBanner();
    showPartialWarnings([]);
    setLoading(true);

    try {
      const { forecastRaw, airQualityRaw, warnings } = await api.fetchWeatherBundle(location, {
        unitSystem: state.unitSystem,
        signal: controller.signal,
        onTelemetry: recordTelemetry
      });

      const viewModel = parser.parseDashboardData({
        location,
        forecastRaw,
        airQualityRaw,
        unitSystem: state.unitSystem
      });

      state.currentLocation = {
        name: viewModel.location.name,
        admin1: viewModel.location.admin1,
        country: viewModel.location.country,
        country_code: viewModel.location.countryCode,
        latitude: viewModel.location.latitude,
        longitude: viewModel.location.longitude,
        elevation: viewModel.location.elevation,
        population: viewModel.location.population,
        postcodes: viewModel.location.postcodes,
        timezone: viewModel.location.timezone
      };
      saveToStorage(STORAGE_KEYS.lastCity, state.currentLocation);

      state.rawPayloads.forecast = forecastRaw;
      state.rawPayloads.airQuality = airQualityRaw;
      state.viewModel = viewModel;
      state.lastFailedAction = null;

      renderDashboard(viewModel);
      showPartialWarnings(warnings);
      if (state.inspectorOpen) {
        renderInspectorContent();
      }
    } catch (err) {
      if (err && err.code === 'ABORTED') {
        return;
      }
      showErrorBanner(err, () => loadWeatherForLocation(location));
      if (state.inspectorOpen) {
        renderInspectorContent();
      }
    } finally {
      if (state.activeWeatherController === controller) {
        state.activeWeatherController = null;
        setLoading(false);
      }
    }
  }

  /**
   * Searches by city name (Geocoding API -> Weather Bundle).
   */
  async function searchAndLoadCity(query) {
    const trimmed = String(query || '').trim();
    if (!trimmed) {
      showErrorBanner(
        new api.WeatherApiError('Please enter a city name (for example: "London", "Tokyo", or "Mumbai").', {
          code: 'VALIDATION_ERROR',
          title: 'City Name Required',
          retryable: false
        })
      );
      el.searchInput.focus();
      return;
    }

    if (state.activeWeatherController) {
      state.activeWeatherController.abort();
    }
    const controller = new AbortController();
    state.activeWeatherController = controller;

    closeSuggestions();
    hideErrorBanner();
    setLoading(true);

    try {
      const { location, raw } = await api.geocodeCity(trimmed, {
        signal: controller.signal,
        onTelemetry: recordTelemetry
      });
      state.rawPayloads.geocoding = raw;

      const { forecastRaw, airQualityRaw, warnings } = await api.fetchWeatherBundle(location, {
        unitSystem: state.unitSystem,
        signal: controller.signal,
        onTelemetry: recordTelemetry
      });

      const viewModel = parser.parseDashboardData({
        location,
        forecastRaw,
        airQualityRaw,
        unitSystem: state.unitSystem
      });

      state.currentLocation = {
        name: viewModel.location.name,
        admin1: viewModel.location.admin1,
        country: viewModel.location.country,
        country_code: viewModel.location.countryCode,
        latitude: viewModel.location.latitude,
        longitude: viewModel.location.longitude,
        elevation: viewModel.location.elevation,
        population: viewModel.location.population,
        postcodes: viewModel.location.postcodes,
        timezone: viewModel.location.timezone
      };
      saveToStorage(STORAGE_KEYS.lastCity, state.currentLocation);

      state.rawPayloads.forecast = forecastRaw;
      state.rawPayloads.airQuality = airQualityRaw;
      state.viewModel = viewModel;
      state.lastFailedAction = null;

      renderDashboard(viewModel);
      showPartialWarnings(warnings);
      if (state.inspectorOpen) {
        renderInspectorContent();
      }
    } catch (err) {
      if (err && err.code === 'ABORTED') {
        return;
      }
      showErrorBanner(err, () => searchAndLoadCity(trimmed));
      if (state.inspectorOpen) {
        renderInspectorContent();
      }
    } finally {
      if (state.activeWeatherController === controller) {
        state.activeWeatherController = null;
        setLoading(false);
      }
    }
  }

  /**
   * Uses browser Geolocation API + reverse geocoding to fetch weather for user's coordinates.
   */
  function handleUseCurrentLocation() {
    if (!navigator.geolocation) {
      showErrorBanner(
        new api.WeatherApiError('Geolocation is not supported by your browser.', {
          code: 'UNSUPPORTED_ENV',
          title: 'Geolocation Unavailable',
          retryable: false
        })
      );
      return;
    }

    hideErrorBanner();
    setLoading(true);
    setNetworkStatus('loading', 'Locating...');

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const { latitude, longitude } = position.coords;
        let resolvedLocation = {
          name: 'Current Location',
          latitude,
          longitude,
          country: '',
          country_code: '',
          admin1: ''
        };

        try {
          const { location, raw } = await api.reverseGeocode(latitude, longitude, {
            onTelemetry: recordTelemetry
          });
          resolvedLocation = location;
          state.rawPayloads.geocoding = raw;
        } catch {
          // Non-fatal: continue loading weather directly from coordinates
        }

        await loadWeatherForLocation(resolvedLocation);
      },
      (geoErr) => {
        setLoading(false);
        const msgMap = {
          1: 'Location access was denied. Allow location permission or search for a city manually.',
          2: 'Your device could not determine its geographic position.',
          3: 'Location lookup timed out. Please try again or search by city name.'
        };
        showErrorBanner(
          new api.WeatherApiError(msgMap[geoErr.code] || 'Unable to acquire device location.', {
            code: 'GEOLOCATION_ERROR',
            title: 'Location Access Failed',
            detail: geoErr.message || `Geolocation error code ${geoErr.code}`,
            retryable: true
          }),
          handleUseCurrentLocation
        );
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
    );
  }

  /**
   * Renders the full dashboard view model to the DOM.
   */
  function renderDashboard(vm) {
    applyAtmosphericTheme(vm.current.weatherMeta.category, vm.current.isDay);
    renderCityChips();

    // Location & Hero Card
    el.locationName.textContent = vm.location.name;
    el.countryBadge.textContent = vm.location.countryCode || vm.location.country || 'LOC';
    updatePinButtonState();

    const metaParts = [
      vm.location.admin1,
      vm.location.country,
      vm.location.latitude !== null ? `${vm.location.latitude.toFixed(2)}°, ${vm.location.longitude.toFixed(2)}°` : '',
      vm.location.elevation !== null ? `${Math.round(vm.location.elevation)} m elev` : ''
    ].filter(Boolean);
    el.locationMeta.textContent = metaParts.join(' · ');

    updateLiveClock(vm.location.timezone);
    startClockInterval(vm.location.timezone);

    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    el.lastUpdated.textContent = `Updated ${nowTime}`;

    el.heroIcon.innerHTML = weatherCodes.getWeatherIconSvg(vm.current.weatherCode, vm.current.isDay);
    el.currentTemp.textContent = `${formatNumber(vm.current.temperature, 0)}${vm.units.temperature}`;
    el.currentCondition.textContent = vm.current.weatherMeta.label;
    el.feelsLike.textContent = `${formatNumber(vm.current.apparentTemperature, 0)}${vm.units.temperature}`;
    el.todayHighLow.textContent = `${formatNumber(vm.current.todayHigh, 0)}° / ${formatNumber(vm.current.todayLow, 0)}°`;
    el.precipChance.textContent =
      vm.current.precipChanceToday !== null ? `${formatNumber(vm.current.precipChanceToday, 0)}%` : '—';

    // Core Telemetry Grid
    const humidityVal = vm.current.humidity !== null ? Math.max(0, Math.min(100, vm.current.humidity)) : 0;
    el.metricHumidity.textContent =
      vm.current.humidity !== null ? `${formatNumber(vm.current.humidity, 0)}${vm.units.humidity}` : '—';
    el.humidityBar.style.width = `${humidityVal}%`;
    el.metricDewpoint.textContent =
      vm.current.dewPoint !== null
        ? `Dew point ${formatNumber(vm.current.dewPoint, 1)}${vm.units.dewPoint}`
        : 'Dew point —';

    el.metricWind.textContent =
      vm.current.windSpeed !== null ? `${formatNumber(vm.current.windSpeed, 1)} ${vm.units.windSpeed}` : '—';
    el.metricWindGusts.textContent =
      vm.current.windGusts !== null
        ? `Gusts up to ${formatNumber(vm.current.windGusts, 1)} ${vm.units.windSpeed}`
        : 'Gusts —';
    const windDeg = vm.current.windDirectionDeg ?? 0;
    el.windArrow.style.transform = `rotate(${windDeg}deg)`;
    el.windDirLabel.textContent = `${vm.current.windCardinal} ${Math.round(windDeg)}°`;

    el.metricPressure.textContent =
      vm.current.pressureMsl !== null ? `${formatNumber(vm.current.pressureMsl, 0)} ${vm.units.pressure}` : '—';
    el.metricPressureSurface.textContent =
      vm.current.surfacePressure !== null
        ? `Surface ${formatNumber(vm.current.surfacePressure, 0)} ${vm.units.pressure}`
        : 'Surface —';

    const cloudVal = vm.current.cloudCover !== null ? Math.max(0, Math.min(100, vm.current.cloudCover)) : 0;
    el.metricCloudCover.textContent =
      vm.current.cloudCover !== null ? `${formatNumber(vm.current.cloudCover, 0)}${vm.units.cloudCover}` : '—';
    el.cloudBar.style.width = `${cloudVal}%`;
    el.metricPrecip.textContent =
      vm.current.precipitation !== null
        ? `Current precip ${formatNumber(vm.current.precipitation, 2)} ${vm.units.precipitation}`
        : 'Current precip —';

    // Air Quality & UV
    const aq = vm.airQuality;
    el.metricAqi.textContent = aq.usAqi !== null ? `${Math.round(aq.usAqi)} AQI` : 'N/A';
    el.metricAqiBadge.textContent = aq.rating.label;
    el.metricAqiBadge.className = `quality-badge ${aq.rating.tone}`.trim();
    const pmText = aq.pm25 !== null ? `PM2.5 ${formatNumber(aq.pm25, 1)} ${vm.units.pm25}` : 'PM2.5 —';
    el.metricAqiDetail.textContent = `${pmText} · UV ${aq.uvLabel}`;

    // Daylight Arc & Sun Times
    el.sunriseTime.textContent = `Sunrise ${vm.current.sunriseFormatted}`;
    el.sunsetTime.textContent = `Sunset ${vm.current.sunsetFormatted}`;
    el.solarArcWrap.innerHTML = buildSolarArcSvg(vm.current.daylightProgress);

    // Hourly Chart + Cards
    el.hourlyChartContainer.innerHTML = buildHourlyChartSvg(vm.hourly, vm.units.temperature);
    renderHourlyList(vm.hourly, vm.units.temperature);

    // 7-Day Daily List
    el.timezonePill.textContent = `Timezone: ${vm.location.timezone}${
      vm.location.timezoneAbbr ? ` (${vm.location.timezoneAbbr})` : ''
    }`;
    renderDailyList(vm.daily);
  }

  function applyAtmosphericTheme(category, isDay) {
    el.body.classList.remove('theme-day-clear', 'theme-day-cloudy', 'theme-day-rain', 'theme-day-snow', 'theme-night');
    if (!isDay) {
      el.body.classList.add('theme-night');
      return;
    }
    const themeMap = {
      clear: 'theme-day-clear',
      cloudy: 'theme-day-cloudy',
      rain: 'theme-day-rain',
      snow: 'theme-day-snow'
    };
    el.body.classList.add(themeMap[category] || 'theme-day-clear');
  }

  function updateLiveClock(timezone) {
    try {
      const formatted = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone || 'UTC',
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit'
      }).format(new Date());
      el.localDatetime.textContent = `Local time: ${formatted}`;
    } catch {
      el.localDatetime.textContent = state.viewModel
        ? `Observation time: ${state.viewModel.current.timeFormatted}`
        : '—';
    }
  }

  function startClockInterval(timezone) {
    if (state.clockTimer) {
      clearInterval(state.clockTimer);
    }
    state.clockTimer = setInterval(() => updateLiveClock(timezone), 30000);
  }

  function renderHourlyList(hourly, tempUnit) {
    el.hourlyList.textContent = '';
    const frag = document.createDocumentFragment();

    hourly.forEach((slot) => {
      const card = document.createElement('div');
      card.className = `hour-item${slot.isNow ? ' now' : ''}`;

      const timeEl = document.createElement('span');
      timeEl.className = 'hour-time';
      timeEl.textContent = slot.label;

      const iconWrap = document.createElement('div');
      iconWrap.className = 'hour-icon';
      iconWrap.setAttribute('aria-hidden', 'true');
      iconWrap.innerHTML = weatherCodes.getWeatherIconSvg(slot.weatherCode, slot.isDay);

      const tempEl = document.createElement('span');
      tempEl.className = 'hour-temp';
      tempEl.textContent = `${formatNumber(slot.temperature, 0)}${tempUnit}`;

      const precipEl = document.createElement('span');
      precipEl.className = 'hour-precip';
      precipEl.textContent = slot.precipProbability !== null && slot.precipProbability > 0
        ? `💧 ${Math.round(slot.precipProbability)}%`
        : '';

      card.title = `${slot.weatherMeta.label} · Humidity ${formatNumber(slot.humidity, 0)}% · Wind ${formatNumber(slot.windSpeed, 1)}`;
      card.append(timeEl, iconWrap, tempEl, precipEl);
      frag.appendChild(card);
    });

    el.hourlyList.appendChild(frag);
  }

  function renderDailyList(daily) {
    el.dailyList.textContent = '';
    const frag = document.createDocumentFragment();

    daily.forEach((day) => {
      const row = document.createElement('div');
      row.className = 'daily-row';

      const dayLabel = document.createElement('div');
      dayLabel.className = 'daily-day';
      dayLabel.textContent = day.dayName;

      const iconWrap = document.createElement('div');
      iconWrap.className = 'daily-icon';
      iconWrap.setAttribute('aria-hidden', 'true');
      iconWrap.innerHTML = weatherCodes.getWeatherIconSvg(day.weatherCode, true);

      const cond = document.createElement('div');
      cond.className = 'daily-condition';
      cond.textContent = day.weatherMeta.label;

      const precip = document.createElement('div');
      precip.className = 'daily-precip-pill';
      precip.textContent = day.precipProbMax !== null && day.precipProbMax > 0
        ? `💧 ${Math.round(day.precipProbMax)}%`
        : '';

      const low = document.createElement('div');
      low.className = 'daily-temp-low';
      low.textContent = `${formatNumber(day.tempMin, 0)}°`;

      const track = document.createElement('div');
      track.className = 'temp-range-track';
      track.setAttribute('aria-hidden', 'true');
      const fill = document.createElement('div');
      fill.className = 'temp-range-fill';
      fill.style.left = `${day.rangeStartPct}%`;
      fill.style.width = `${day.rangeWidthPct}%`;
      track.appendChild(fill);

      const high = document.createElement('div');
      high.className = 'daily-temp-high';
      high.textContent = `${formatNumber(day.tempMax, 0)}°`;

      row.append(dayLabel, iconWrap, cond, precip, low, track, high);
      frag.appendChild(row);
    });

    el.dailyList.appendChild(frag);
  }

  /**
   * Generates an SVG temperature & precipitation sparkline chart from hourly data.
   */
  function buildHourlyChartSvg(hourly, tempUnit) {
    if (!Array.isArray(hourly) || hourly.length < 2) return '';
    const temps = hourly.map((h) => h.temperature).filter((v) => v !== null);
    if (temps.length < 2) return '';

    const w = 960;
    const h = 104;
    const padX = 20;
    const padTop = 22;
    const padBottom = 18;
    const usableW = w - padX * 2;
    const usableH = h - padTop - padBottom;

    const minT = Math.min(...temps);
    const maxT = Math.max(...temps);
    const span = maxT - minT || 1;

    const points = hourly.map((slot, idx) => {
      const x = padX + (idx / (hourly.length - 1)) * usableW;
      const tVal = slot.temperature !== null ? slot.temperature : minT;
      const y = maxT === minT
        ? padTop + usableH * 0.5
        : padTop + (1 - (tVal - minT) / span) * usableH;
      return { x, y, slot };
    });

    const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${h - 4} L ${points[0].x.toFixed(1)} ${h - 4} Z`;

    const precipBars = points
      .map((p) => {
        const prob = p.slot.precipProbability || 0;
        if (prob <= 0) return '';
        const barH = Math.max(3, (prob / 100) * 34);
        return `<rect x="${(p.x - 5).toFixed(1)}" y="${(h - 4 - barH).toFixed(1)}" width="10" height="${barH.toFixed(1)}" rx="3" fill="rgba(129, 140, 248, 0.35)" />`;
      })
      .join('');

    const labels = points
      .filter((_, idx) => idx % 3 === 0 || idx === points.length - 1)
      .map(
        (p) => `
          <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.4" fill="#38BDF8" stroke="#0F172A" stroke-width="1.5" />
          <text x="${p.x.toFixed(1)}" y="${(p.y - 8).toFixed(1)}" text-anchor="middle" fill="#E2E8F0" font-size="11" font-weight="600">${formatNumber(p.slot.temperature, 0)}${tempUnit}</text>`
      )
      .join('');

    return `
      <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet">
        <defs>
          <linearGradient id="tempAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#38BDF8" stop-opacity="0.32" />
            <stop offset="100%" stop-color="#38BDF8" stop-opacity="0.01" />
          </linearGradient>
        </defs>
        ${precipBars}
        <path d="${areaPath}" fill="url(#tempAreaGrad)" />
        <path d="${linePath}" fill="none" stroke="#38BDF8" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
        ${labels}
      </svg>`;
  }

  /**
   * Generates a solar horizon arc SVG showing daylight progress (0..1).
   */
  function buildSolarArcSvg(progress) {
    const p = progress === null || progress === undefined ? 0.5 : Math.max(0, Math.min(1, progress));
    const cx = 100;
    const cy = 48;
    const r = 42;
    const angle = Math.PI * (1 - p);
    const sunX = cx + r * Math.cos(angle);
    const sunY = cy - r * Math.sin(angle);
    const isNight = progress === 0 || progress === 1;

    return `
      <svg viewBox="0 0 200 56">
        <line x1="20" y1="${cy}" x2="180" y2="${cy}" stroke="rgba(255,255,255,0.18)" stroke-width="1.5" />
        <path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="2" stroke-dasharray="4 4" />
        ${
          !isNight
            ? `<path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${sunX.toFixed(1)} ${sunY.toFixed(1)}" fill="none" stroke="#FBBF24" stroke-width="2.5" stroke-linecap="round" />`
            : ''
        }
        <circle cx="${sunX.toFixed(1)}" cy="${sunY.toFixed(1)}" r="5.5" fill="${isNight ? '#94A3B8' : '#FBBF24'}" stroke="#0F172A" stroke-width="1.5" />
      </svg>`;
  }

  /**
   * Renders pinned favorite & default quick-select city chips.
   */
  function renderCityChips() {
    const combined = [];
    const pushUnique = (city, pinned) => {
      if (!combined.some((c) => sameLocation(c.loc, city))) {
        combined.push({ loc: city, pinned });
      }
    };

    state.favorites.forEach((fav) => pushUnique(fav, true));
    DEFAULT_CITIES.forEach((def) => pushUnique(def, false));

    el.cityChipsList.textContent = '';
    const frag = document.createDocumentFragment();

    combined.slice(0, 8).forEach(({ loc, pinned }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `city-chip${sameLocation(loc, state.currentLocation) ? ' active' : ''}`;
      if (pinned) {
        const star = document.createElement('span');
        star.className = 'chip-star';
        star.textContent = '★';
        btn.appendChild(star);
      }
      const label = document.createElement('span');
      label.textContent = loc.country_code ? `${loc.name}, ${loc.country_code}` : loc.name;
      btn.appendChild(label);

      btn.addEventListener('click', () => {
        el.searchInput.value = loc.name;
        toggleClearBtn();
        loadWeatherForLocation(loc);
      });
      frag.appendChild(btn);
    });

    el.cityChipsList.appendChild(frag);
  }

  function updatePinButtonState() {
    const pinned = isLocationPinned(state.currentLocation);
    el.pinCityBtn.classList.toggle('pinned', pinned);
    el.pinCityBtn.setAttribute('aria-pressed', pinned ? 'true' : 'false');
    el.pinCityBtn.title = pinned ? 'Remove from pinned cities' : 'Pin city to favorites';
  }

  function togglePinCurrentCity() {
    if (!state.currentLocation) return;
    if (isLocationPinned(state.currentLocation)) {
      state.favorites = state.favorites.filter((fav) => !sameLocation(fav, state.currentLocation));
    } else {
      state.favorites = [state.currentLocation, ...state.favorites].slice(0, 6);
    }
    saveToStorage(STORAGE_KEYS.favorites, state.favorites);
    updatePinButtonState();
    renderCityChips();
  }

  /**
   * Autocomplete Suggestions Dropdown
   */
  function toggleClearBtn() {
    el.clearSearchBtn.classList.toggle('hidden', el.searchInput.value.length === 0);
  }

  function closeSuggestions() {
    state.suggestions = [];
    state.activeSuggestionIdx = -1;
    el.suggestionsList.classList.add('hidden');
    el.suggestionsList.textContent = '';
    el.searchInput.setAttribute('aria-expanded', 'false');
  }

  function renderSuggestions(results) {
    state.suggestions = results;
    state.activeSuggestionIdx = -1;
    el.suggestionsList.textContent = '';

    if (!results || results.length === 0) {
      closeSuggestions();
      return;
    }

    const frag = document.createDocumentFragment();
    results.forEach((item, index) => {
      const formatted = parser.formatGeocodingSuggestion(item);
      const li = document.createElement('li');
      li.className = 'suggestion-item';
      li.setAttribute('role', 'option');
      li.dataset.index = String(index);

      const main = document.createElement('div');
      main.className = 'suggestion-main';
      const citySpan = document.createElement('span');
      citySpan.className = 'suggestion-city';
      citySpan.textContent = formatted.title;
      const regionSpan = document.createElement('span');
      regionSpan.className = 'suggestion-region';
      regionSpan.textContent = formatted.subtitle;
      main.append(citySpan, regionSpan);

      const coords = document.createElement('span');
      coords.className = 'suggestion-coords';
      coords.textContent = formatted.coordsText;

      li.append(main, coords);
      li.addEventListener('mousedown', (e) => {
        e.preventDefault();
        selectSuggestion(item);
      });
      frag.appendChild(li);
    });

    el.suggestionsList.appendChild(frag);
    el.suggestionsList.classList.remove('hidden');
    el.searchInput.setAttribute('aria-expanded', 'true');
  }

  function selectSuggestion(item) {
    el.searchInput.value = item.name;
    toggleClearBtn();
    closeSuggestions();
    loadWeatherForLocation(item);
  }

  function scheduleAutocomplete(query) {
    if (state.suggestTimer) clearTimeout(state.suggestTimer);
    if (state.activeSuggestController) {
      state.activeSuggestController.abort();
      state.activeSuggestController = null;
    }

    const trimmed = query.trim();
    if (trimmed.length < 2) {
      closeSuggestions();
      return;
    }

    state.suggestTimer = setTimeout(async () => {
      const controller = new AbortController();
      state.activeSuggestController = controller;
      try {
        const { results, raw } = await api.searchCities(trimmed, {
          count: 6,
          signal: controller.signal,
          onTelemetry: recordTelemetry
        });
        state.rawPayloads.geocoding = raw;
        if (document.activeElement === el.searchInput) {
          renderSuggestions(results);
        }
      } catch (err) {
        if (err && err.code !== 'ABORTED') {
          closeSuggestions();
        }
      }
    }, 300);
  }

  function updateActiveSuggestionHighlight() {
    const items = el.suggestionsList.querySelectorAll('.suggestion-item');
    items.forEach((node, idx) => {
      node.classList.toggle('active', idx === state.activeSuggestionIdx);
    });
  }

  /**
   * Inspector Drawer Rendering
   */
  function toggleInspector(open) {
    state.inspectorOpen = open !== undefined ? open : !state.inspectorOpen;
    el.inspectorDrawer.classList.toggle('hidden', !state.inspectorOpen);
    el.toggleInspectorBtn.setAttribute('aria-expanded', state.inspectorOpen ? 'true' : 'false');
    if (state.inspectorOpen) {
      renderInspectorContent();
    }
  }

  function renderInspectorContent() {
    let payload;
    switch (state.activeTab) {
      case 'parsed':
        payload = state.viewModel || { status: 'No parsed view model loaded yet.' };
        break;
      case 'forecast':
        payload = state.rawPayloads.forecast || { status: 'No Forecast JSON fetched yet.' };
        break;
      case 'airQuality':
        payload = state.rawPayloads.airQuality || { status: 'No Air Quality JSON fetched yet.' };
        break;
      case 'geocoding':
        payload = state.rawPayloads.geocoding || { status: 'No Geocoding JSON fetched yet (search a city to inspect).' };
        break;
      case 'requests':
        payload = state.requestLog;
        break;
      default:
        payload = {};
    }
    el.inspectorCode.textContent = JSON.stringify(payload, null, 2);
  }

  /**
   * Unit System Switching
   */
  function setUnitSystem(nextUnit) {
    if (state.unitSystem === nextUnit) return;
    state.unitSystem = nextUnit;
    saveToStorage(STORAGE_KEYS.unitSystem, nextUnit);

    const isMetric = nextUnit === 'metric';
    el.unitMetricBtn.classList.toggle('active', isMetric);
    el.unitMetricBtn.setAttribute('aria-pressed', String(isMetric));
    el.unitImperialBtn.classList.toggle('active', !isMetric);
    el.unitImperialBtn.setAttribute('aria-pressed', String(!isMetric));

    loadWeatherForLocation(state.currentLocation);
  }

  /**
   * Bind Event Listeners
   */
  function bindEvents() {
    el.searchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (state.activeSuggestionIdx >= 0 && state.suggestions[state.activeSuggestionIdx]) {
        selectSuggestion(state.suggestions[state.activeSuggestionIdx]);
        return;
      }
      searchAndLoadCity(el.searchInput.value);
    });

    el.searchInput.addEventListener('input', () => {
      toggleClearBtn();
      scheduleAutocomplete(el.searchInput.value);
    });

    el.searchInput.addEventListener('keydown', (e) => {
      if (el.suggestionsList.classList.contains('hidden') || state.suggestions.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.activeSuggestionIdx = (state.activeSuggestionIdx + 1) % state.suggestions.length;
        updateActiveSuggestionHighlight();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        state.activeSuggestionIdx =
          (state.activeSuggestionIdx - 1 + state.suggestions.length) % state.suggestions.length;
        updateActiveSuggestionHighlight();
      } else if (e.key === 'Escape') {
        closeSuggestions();
      }
    });

    el.searchInput.addEventListener('blur', () => {
      setTimeout(closeSuggestions, 150);
    });

    el.clearSearchBtn.addEventListener('click', () => {
      el.searchInput.value = '';
      toggleClearBtn();
      closeSuggestions();
      el.searchInput.focus();
    });

    el.geolocateBtn.addEventListener('click', handleUseCurrentLocation);
    el.refreshBtn.addEventListener('click', () => loadWeatherForLocation(state.currentLocation));
    el.pinCityBtn.addEventListener('click', togglePinCurrentCity);

    el.unitMetricBtn.addEventListener('click', () => setUnitSystem('metric'));
    el.unitImperialBtn.addEventListener('click', () => setUnitSystem('imperial'));

    el.errorRetryBtn.addEventListener('click', () => {
      if (typeof state.lastFailedAction === 'function') {
        state.lastFailedAction();
      } else {
        loadWeatherForLocation(state.currentLocation);
      }
    });
    el.errorDismissBtn.addEventListener('click', hideErrorBanner);
    el.partialWarningClose.addEventListener('click', () => el.partialWarning.classList.add('hidden'));

    // Inspector Drawer & Tabs
    el.toggleInspectorBtn.addEventListener('click', () => toggleInspector());
    el.closeInspectorBtn.addEventListener('click', () => toggleInspector(false));

    document.querySelectorAll('.inspector-tabs .tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.inspector-tabs .tab-btn').forEach((b) => {
          b.classList.remove('active');
          b.setAttribute('aria-selected', 'false');
        });
        btn.classList.add('active');
        btn.setAttribute('aria-selected', 'true');
        state.activeTab = btn.dataset.tab;
        renderInspectorContent();
      });
    });

    // Error Handling Test Lab buttons inside Inspector
    document.querySelectorAll('[data-sim-error]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const kind = btn.dataset.simError;
        try {
          await api.simulateErrorScenario(kind, { onTelemetry: recordTelemetry });
        } catch (err) {
          showErrorBanner(err, () => loadWeatherForLocation(state.currentLocation));
          if (state.inspectorOpen && state.activeTab === 'requests') {
            renderInspectorContent();
          }
        }
      });
    });

    // Online / Offline events
    window.addEventListener('offline', () => {
      setNetworkStatus('offline', 'Offline');
      showErrorBanner(
        new api.WeatherApiError(
          'Your internet connection dropped. Weather updates will resume once reconnected.',
          {
            code: 'OFFLINE_ERROR',
            title: 'No Internet Connection',
            retryable: true
          }
        )
      );
    });

    window.addEventListener('online', () => {
      setNetworkStatus('online', 'Live API');
      hideErrorBanner();
      loadWeatherForLocation(state.currentLocation);
    });
  }

  /**
   * Initialize Dashboard
   */
  function init() {
    const isMetric = state.unitSystem === 'metric';
    el.unitMetricBtn.classList.toggle('active', isMetric);
    el.unitMetricBtn.setAttribute('aria-pressed', String(isMetric));
    el.unitImperialBtn.classList.toggle('active', !isMetric);
    el.unitImperialBtn.setAttribute('aria-pressed', String(!isMetric));

    bindEvents();
    renderCityChips();
    loadWeatherForLocation(state.currentLocation);
  }

  init();
})();

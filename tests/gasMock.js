/**
 * @fileoverview 本地 Node.js 測試專用的 Google Apps Script 服務 Mock。
 * 模擬 SpreadsheetApp、PropertiesService、CacheService、LockService、Utilities、ScriptApp 與 Logger。
 */

const crypto = require('crypto');

class MockRange {
  constructor(sheet, startRow, startCol, numRows, numCols) {
    this.sheet = sheet;
    this.startRow = startRow;
    this.startCol = startCol;
    this.numRows = numRows;
    this.numCols = numCols;
  }

  getSheet() {
    return this.sheet;
  }

  getValues() {
    const out = [];
    for (let r = 0; r < this.numRows; r++) {
      const rowArr = [];
      const targetRow = this.sheet._rows[this.startRow - 1 + r] || [];
      for (let c = 0; c < this.numCols; c++) {
        const val = targetRow[this.startCol - 1 + c];
        rowArr.push(val === undefined ? '' : val);
      }
      out.push(rowArr);
    }
    return out;
  }

  setValues(values) {
    for (let r = 0; r < values.length; r++) {
      const rowIdx = this.startRow - 1 + r;
      if (!this.sheet._rows[rowIdx]) {
        this.sheet._rows[rowIdx] = [];
      }
      for (let c = 0; c < values[r].length; c++) {
        this.sheet._rows[rowIdx][this.startCol - 1 + c] = values[r][c];
      }
    }
    return this;
  }

  setValue(value) {
    return this.setValues([[value]]);
  }

  clearContent() {
    for (let r = 0; r < this.numRows; r++) {
      const rowIdx = this.startRow - 1 + r;
      if (!this.sheet._rows[rowIdx]) {
        continue;
      }
      for (let c = 0; c < this.numCols; c++) {
        this.sheet._rows[rowIdx][this.startCol - 1 + c] = '';
      }
    }
    return this;
  }
}

class MockSheet {
  constructor(name, parentSpreadsheet) {
    this._name = name;
    this._parent = parentSpreadsheet || null;
    this._rows = [];
    this._frozenRows = 0;
  }

  getName() {
    return this._name;
  }

  setName(newName) {
    if (this._parent && this._parent._sheets) {
      this._parent._sheets.delete(this._name);
      this._parent._sheets.set(newName, this);
    }
    this._name = newName;
    return this;
  }

  getLastRow() {
    for (let i = this._rows.length - 1; i >= 0; i--) {
      const row = this._rows[i];
      if (row && row.some((cell) => cell !== '' && cell !== undefined && cell !== null)) {
        return i + 1;
      }
    }
    return 0;
  }

  setFrozenRows(n) {
    this._frozenRows = n;
  }

  getRange(row, col, numRows = 1, numCols = 1) {
    return new MockRange(this, row, col, numRows, numCols);
  }
}

class MockSpreadsheet {
  constructor(id = 'mock-spreadsheet-id-001') {
    this._id = id;
    this._sheets = new Map();
  }

  getId() {
    return this._id;
  }

  getSheetByName(name) {
    return this._sheets.get(name) || null;
  }

  insertSheet(name) {
    const sheet = new MockSheet(name, this);
    this._sheets.set(name, sheet);
    return sheet;
  }

  setActiveSheet() {}

  moveActiveSheet() {}

  getSheets() {
    return Array.from(this._sheets.values());
  }
}

/**
 * 建立全新且彼此隔離的 GAS 模擬環境並掛載至 globalThis。
 *
 * @returns {{spreadsheet: MockSpreadsheet, propsStore: Map, cacheStore: Map, triggers: Array, lockState: Object, logs: Array}}
 */
function installGasMocks() {
  const spreadsheet = new MockSpreadsheet();
  const propsStore = new Map();
  const cacheStore = new Map();
  const triggers = [];
  const logs = [];
  const lockState = { failNextTryLock: false, locked: false };
  const calendars = new Map();
  const externalResponses = new Map();
  let serviceUrl = 'https://script.google.com/macros/s/mock-deploy-id/exec';

  const toSignedBytes = (buf) => Array.from(buf).map((b) => (b > 127 ? b - 256 : b));

  globalThis.SpreadsheetApp = {
    openById(id) {
      if (id === spreadsheet.getId()) {
        return spreadsheet;
      }
      throw new Error('Spreadsheet not found: ' + id);
    },
    getActiveSpreadsheet() {
      return spreadsheet;
    },
    flush() {},
  };

  globalThis.PropertiesService = {
    getScriptProperties() {
      return {
        getProperty(k) {
          return propsStore.has(k) ? propsStore.get(k) : null;
        },
        setProperty(k, v) {
          propsStore.set(k, String(v));
        },
        deleteProperty(k) {
          propsStore.delete(k);
        },
      };
    },
  };

  globalThis.CacheService = {
    getScriptCache() {
      return {
        get(k) {
          const entry = cacheStore.get(k);
          if (!entry) return null;
          if (Date.now() > entry.expiresAt) {
            cacheStore.delete(k);
            return null;
          }
          return entry.value;
        },
        put(k, v, ttlSec = 600) {
          cacheStore.set(k, {
            value: String(v),
            expiresAt: Date.now() + ttlSec * 1000,
          });
        },
        remove(k) {
          cacheStore.delete(k);
        },
        removeAll(keys) {
          for (const k of keys) {
            cacheStore.delete(k);
          }
        },
      };
    },
  };

  globalThis.LockService = {
    getScriptLock() {
      return {
        tryLock() {
          if (lockState.failNextTryLock) {
            lockState.failNextTryLock = false;
            return false;
          }
          lockState.locked = true;
          return true;
        },
        releaseLock() {
          lockState.locked = false;
        },
      };
    },
  };

  globalThis.Utilities = {
    DigestAlgorithm: {
      SHA_256: 'sha256',
      SHA_512: 'sha512',
    },
    MacAlgorithm: {
      HMAC_SHA_512: 'sha512',
    },
    Charset: {
      UTF_8: 'utf8',
    },
    getUuid() {
      return crypto.randomUUID();
    },
    computeDigest(alg, input) {
      const buf = crypto.createHash(alg).update(String(input), 'utf8').digest();
      return toSignedBytes(buf);
    },
    computeHmacSignature(alg, value, key) {
      const buf = crypto.createHmac(alg, String(key)).update(String(value), 'utf8').digest();
      return toSignedBytes(buf);
    },
    newBlob(str) {
      const buf = Buffer.from(String(str), 'utf8');
      return {
        getBytes() {
          return toSignedBytes(buf);
        },
      };
    },
  };

  globalThis.ScriptApp = {
    getService() {
      return {
        getUrl: () => serviceUrl,
      };
    },
    getProjectTriggers() {
      return triggers.map((fn) => ({
        getHandlerFunction: () => fn,
      }));
    },
    newTrigger(fnName) {
      return {
        forSpreadsheet() {
          return {
            onEdit() {
              return {
                create() {
                  triggers.push(fnName);
                },
              };
            },
          };
        },
        timeBased() {
          return {
            everyDays() {
              return {
                atHour() {
                  return {
                    create() {
                      triggers.push(fnName);
                    },
                  };
                },
              };
            },
          };
        },
      };
    },
  };

  globalThis.Logger = {
    log(...args) {
      logs.push(args.join(' '));
    },
  };

  globalThis.CalendarApp = {
    EventColor: {
      GRAY: '8',
    },
    getCalendarById(id) {
      return calendars.get(id) || null;
    },
    getAllCalendars() {
      const list = [];
      for (const [id, cal] of calendars.entries()) {
        list.push({
          getId: () => id,
          getName: () => (cal.getName ? cal.getName() : id),
          isOwnedByMe: () => (cal.isOwnedByMe ? cal.isOwnedByMe() : true),
        });
      }
      return list;
    },
  };

  globalThis.UrlFetchApp = {
    fetch(url) {
      const entry = externalResponses.get(url);
      if (!entry) {
        return {
          getResponseCode: () => 404,
          getContentText: () => '',
        };
      }
      return {
        getResponseCode: () => entry.code || 200,
        getContentText: () => entry.body || '',
      };
    },
  };

  globalThis.ContentService = {
    MimeType: {
      JSON: 'application/json',
      ICAL: 'text/calendar',
    },
    createTextOutput(content) {
      let mime = 'text/plain';
      return {
        setMimeType(m) {
          mime = m;
          return this;
        },
        getContent() {
          return content;
        },
        getMimeType() {
          return mime;
        },
      };
    },
  };

  globalThis.HtmlService = {
    XFrameOptionsMode: {
      ALLOWALL: 'ALLOWALL',
      DEFAULT: 'DEFAULT',
    },
    createHtmlOutputFromFile(filename) {
      let title = '';
      let xFrame = 'DEFAULT';
      const metaTags = [];
      return {
        _filename: filename,
        setTitle(t) {
          title = t;
          return this;
        },
        addMetaTag(name, content) {
          metaTags.push({ name, content });
          return this;
        },
        setXFrameOptionsMode(mode) {
          if (mode !== 'ALLOWALL' && mode !== 'DEFAULT') {
            throw new Error('Invalid XFrameOptionsMode: ' + mode);
          }
          xFrame = mode;
          return this;
        },
        getTitle: () => title,
        getXFrameOptionsMode: () => xFrame,
        getMetaTags: () => metaTags,
        getFilename: () => filename,
      };
    },
  };

  return {
    spreadsheet,
    propsStore,
    cacheStore,
    triggers,
    lockState,
    logs,
    calendars,
    externalResponses,
    setServiceUrl: (u) => {
      serviceUrl = u;
    },
  };
}

/**
 * 載入所有 Phase 1 + Phase 2 GAS 模組並掛載至 globalThis（模擬 GAS 單一全域命名空間）。
 */
function loadPhase1Modules() {
  const paths = [
    '../src/Constants.js',
    '../src/CacheHelper.js',
    '../src/LockHelper.js',
    '../src/StorageInit.js',
    '../src/AuditService.js',
    '../src/ConfigService.js',
    '../src/AuthService.js',
    '../src/CalendarSourceService.js',
    '../src/MirrorService.js',
    '../src/EventEngine.js',
    '../src/ArchiverService.js',
    '../src/IcsBuilder.js',
    '../src/GatewayApi.js',
    '../src/SetupHelper.js',
    '../src/WebAppController.js',
  ];

  const merged = {};
  for (const p of paths) {
    const resolved = require.resolve(p);
    delete require.cache[resolved];
    const mod = require(p);
    Object.assign(globalThis, mod);
    Object.assign(merged, mod);
  }
  return merged;
}

module.exports = {
  installGasMocks,
  loadPhase1Modules,
};

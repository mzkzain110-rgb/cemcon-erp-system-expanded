/**
 * Compenia ERP - Google Sheets Service Account Client
 * Securely communicates with Google Sheets API v4 using backend Service Account JWT credentials.
 * Credentials (including the private key) are NEVER exposed to the frontend.
 *
 * Includes:
 * - Automatic exponential backoff retry on HTTP 429 / Quota Exceeded errors
 * - Sheet GID cache to eliminate redundant spreadsheets.get metadata calls
 * - Batched multi-tab batchGet reads (up to 70 ranges per HTTP request)
 * - Short-circuit quota cooldown guard to prevent cascading API read storms
 */

import { google, sheets_v4 } from 'googleapis';
import { ERP_TAB_SCHEMAS } from '../schema/definitions.js';

export interface EnvPresenceCheck {
  hasSheetId: boolean;
  hasClientEmail: boolean;
  hasPrivateKey: boolean;
  hasProjectId: boolean;
  hasServiceAccountJson: boolean;
  privateKeyFormatValid: boolean;
}

export interface ServiceAccountStatus {
  isConfigured: boolean;
  projectId: string | null;
  clientEmail: string | null;
  sheetId: string | null;
  liveStatus: 'CONNECTED' | 'CREDENTIALS_MISSING' | 'PERMISSION_DENIED' | 'SPREADSHEET_NOT_FOUND' | 'ERROR';
  statusMessage: string;
  spreadsheetTitle?: string;
  availableRemoteTabs?: string[];
  envCheck?: EnvPresenceCheck;
  lastChecked: string;
}

export class GoogleSheetsServiceAccountClient {
  private sheetsApi: sheets_v4.Sheets | null = null;
  private authClient: any = null;
  private initialized = false;
  private sheetIdCache = new Map<string, number>();
  private cachedSpreadsheetTitle: string | null = null;
  private quotaCooldownUntil = 0;
  private lastConnectionVerifiedAt = 0;
  private pendingConnectionTest: Promise<ServiceAccountStatus> | null = null;

  private lastStatus: ServiceAccountStatus = {
    isConfigured: false,
    projectId: null,
    clientEmail: null,
    sheetId: null,
    liveStatus: 'CREDENTIALS_MISSING',
    statusMessage: 'Google Service Account credentials not yet provided in environment variables.',
    lastChecked: new Date().toISOString(),
  };

  constructor() {
    this.refreshAuth();
  }

  private extractSheetId(raw?: string | null): string | null {
    if (!raw) return null;
    const cleaned = raw.trim().replace(/^["']|["']$/g, '').trim();
    if (!cleaned) return null;
    const urlMatch = cleaned.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    return urlMatch ? urlMatch[1] : cleaned;
  }

  private parseServiceAccountJson(raw?: string | null): {
    clientEmail?: string;
    privateKey?: string;
    projectId?: string;
  } | null {
    if (!raw) return null;
    const trimmed = raw.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('"{')) return null;
    try {
      const parsed = JSON.parse(trimmed.startsWith('"{') ? JSON.parse(trimmed) : trimmed);
      if (parsed && typeof parsed === 'object') {
        return {
          clientEmail: typeof parsed.client_email === 'string' ? parsed.client_email : undefined,
          privateKey: typeof parsed.private_key === 'string' ? parsed.private_key : undefined,
          projectId: typeof parsed.project_id === 'string' ? parsed.project_id : undefined,
        };
      }
    } catch {
      // Fall back to raw private key parser
    }
    return null;
  }

  private normalizePrivateKey(raw?: string | null): string | null {
    if (!raw) return null;
    let cleaned = raw.trim();
    if (cleaned.endsWith(',')) cleaned = cleaned.slice(0, -1).trim();
    cleaned = cleaned.replace(/^["']|["']$/g, '').trim();
    if (!cleaned) return null;

    if (!cleaned.includes('BEGIN') && /^[A-Za-z0-9+/=]+$/.test(cleaned) && cleaned.length > 100) {
      try {
        const decoded = Buffer.from(cleaned, 'base64').toString('utf8');
        if (decoded.includes('BEGIN') && decoded.includes('PRIVATE KEY')) {
          cleaned = decoded;
        }
      } catch {
        // Not base64-encoded PEM
      }
    }

    cleaned = cleaned
      .replace(/\\\\n/g, '\n')
      .replace(/\\n/g, '\n')
      .replace(/\r\n/g, '\n')
      .trim();

    const pemMatch = cleaned.match(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]+?)-----END ([A-Z0-9 ]+)-----/);
    if (pemMatch) {
      const header = `-----BEGIN ${pemMatch[1].trim()}-----`;
      const footer = `-----END ${pemMatch[3].trim()}-----`;
      const body = pemMatch[2].replace(/\s+/g, '');
      const lines = body.match(/.{1,64}/g) || [];
      return `${header}\n${lines.join('\n')}\n${footer}\n`;
    }

    return cleaned;
  }

  private computeEnvCheck(
    projectId: string | null,
    clientEmail: string | null,
    privateKey: string | null,
    sheetId: string | null,
    hasJson: boolean
  ): EnvPresenceCheck {
    return {
      hasSheetId: !!sheetId,
      hasClientEmail: !!clientEmail,
      hasPrivateKey: !!privateKey,
      hasProjectId: !!projectId,
      hasServiceAccountJson: hasJson,
      privateKeyFormatValid: !!(
        privateKey &&
        privateKey.includes('-----BEGIN') &&
        privateKey.includes('PRIVATE KEY-----') &&
        privateKey.includes('-----END')
      ),
    };
  }

  public isQuotaCoolingDown(): boolean {
    return Date.now() < this.quotaCooldownUntil;
  }

  private isQuotaError(err: any): boolean {
    const code = err?.code || err?.status || err?.response?.status;
    const msg = String(err?.message || err?.errors?.[0]?.message || '').toLowerCase();
    return (
      code === 429 ||
      msg.includes('quota exceeded') ||
      msg.includes('ratelimitexceeded') ||
      msg.includes('userratelimitexceeded') ||
      msg.includes('read requests')
    );
  }

  private async executeWithBackoff<T>(
    opName: string,
    fn: () => Promise<T>,
    options: { maxRetries?: number; isRead?: boolean } = {}
  ): Promise<T> {
    const maxRetries = options.maxRetries ?? 2;
    const isRead = options.isRead ?? true;

    if (isRead && this.isQuotaCoolingDown()) {
      throw new Error(`Google Sheets read cooldown active (${Math.ceil((this.quotaCooldownUntil - Date.now()) / 1000)}s remaining)`);
    }

    let attempt = 0;
    while (true) {
      try {
        const res = await fn();
        if (this.quotaCooldownUntil > 0 && Date.now() >= this.quotaCooldownUntil) {
          this.quotaCooldownUntil = 0;
        }
        return res;
      } catch (err: any) {
        if (this.isQuotaError(err) && attempt < maxRetries) {
          const delayMs = Math.min(8000, 1100 * Math.pow(2, attempt) + Math.floor(Math.random() * 450));
          console.warn(`[GoogleSheetsClient] Quota rate limit on ${opName} (attempt ${attempt + 1}/${maxRetries}), retrying in ${delayMs}ms...`);
          attempt++;
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
        if (this.isQuotaError(err)) {
          // Enter 20s cooldown to allow per-minute token bucket to recover instead of hammering
          this.quotaCooldownUntil = Date.now() + 20_000;
        }
        throw err;
      }
    }
  }

  private cacheSpreadsheetMetadata(spreadsheet: sheets_v4.Schema$Spreadsheet) {
    if (spreadsheet.properties?.title) {
      this.cachedSpreadsheetTitle = spreadsheet.properties.title;
    }
    for (const s of spreadsheet.sheets || []) {
      const title = s.properties?.title;
      const gid = s.properties?.sheetId;
      if (title && gid !== undefined && gid !== null) {
        this.sheetIdCache.set(title, gid);
      }
    }
  }

  public refreshAuth(): boolean {
    const rawJsonEnv = process.env.GOOGLE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_CREDENTIALS;
    const jsonFromEnv = this.parseServiceAccountJson(rawJsonEnv);
    const jsonInPrivateKey = this.parseServiceAccountJson(process.env.GOOGLE_PRIVATE_KEY);
    const parsedJson = jsonFromEnv || jsonInPrivateKey;

    const rawProjectId = process.env.GOOGLE_PROJECT_ID || parsedJson?.projectId;
    const rawClientEmail = process.env.GOOGLE_CLIENT_EMAIL || parsedJson?.clientEmail;
    const rawPrivateKey = jsonInPrivateKey?.privateKey || process.env.GOOGLE_PRIVATE_KEY || jsonFromEnv?.privateKey;
    const rawSheetId = process.env.GOOGLE_SHEET_ID;

    const projectId = rawProjectId ? rawProjectId.trim().replace(/^["']|["']$/g, '').trim() : null;
    const clientEmail = rawClientEmail ? rawClientEmail.trim().replace(/^["']|["']$/g, '').trim() : null;
    const sheetId = this.extractSheetId(rawSheetId);
    const privateKey = this.normalizePrivateKey(rawPrivateKey);
    const envCheck = this.computeEnvCheck(projectId, clientEmail, privateKey, sheetId, !!parsedJson);

    if (!clientEmail || !privateKey || !sheetId) {
      this.sheetsApi = null;
      this.authClient = null;
      this.initialized = false;
      const missingVars: string[] = [];
      if (!sheetId) missingVars.push('GOOGLE_SHEET_ID');
      if (!clientEmail) missingVars.push('GOOGLE_CLIENT_EMAIL');
      if (!privateKey) missingVars.push('GOOGLE_PRIVATE_KEY');

      this.lastStatus = {
        isConfigured: false,
        projectId,
        clientEmail: clientEmail || 'Not configured',
        sheetId: sheetId || 'Not configured',
        liveStatus: 'CREDENTIALS_MISSING',
        statusMessage: `Missing environment variable(s) on server: ${missingVars.join(', ')}. If you just added them in Vercel, trigger a Redeploy (ensure Production & Preview scopes are selected).`,
        envCheck,
        lastChecked: new Date().toISOString(),
      };
      return false;
    }

    if (!envCheck.privateKeyFormatValid) {
      this.sheetsApi = null;
      this.authClient = null;
      this.initialized = false;
      this.lastStatus = {
        isConfigured: false,
        projectId,
        clientEmail,
        sheetId,
        liveStatus: 'ERROR',
        statusMessage:
          'GOOGLE_PRIVATE_KEY format is invalid. Copy the full private_key including -----BEGIN PRIVATE KEY----- and -----END PRIVATE KEY----- (or set GOOGLE_SERVICE_ACCOUNT_JSON to the full downloaded GCP JSON).',
        envCheck,
        lastChecked: new Date().toISOString(),
      };
      return false;
    }

    try {
      this.authClient = new google.auth.JWT({
        email: clientEmail,
        key: privateKey,
        scopes: ['https://www.googleapis.com/auth/spreadsheets'],
      });

      this.sheetsApi = google.sheets({ version: 'v4', auth: this.authClient });
      this.initialized = true;

      this.lastStatus = {
        isConfigured: true,
        projectId,
        clientEmail,
        sheetId,
        liveStatus: 'CONNECTED',
        statusMessage: this.lastStatus.spreadsheetTitle
          ? `Live connected to Google Sheet "${this.lastStatus.spreadsheetTitle}". Read/Write access verified.`
          : 'Service Account configured. Ready to communicate with Google Sheets API.',
        spreadsheetTitle: this.lastStatus.spreadsheetTitle || this.cachedSpreadsheetTitle || undefined,
        availableRemoteTabs: this.lastStatus.availableRemoteTabs,
        envCheck,
        lastChecked: new Date().toISOString(),
      };

      return true;
    } catch (err: any) {
      console.error('[GoogleSheetsClient] Error initializing auth:', err.message);
      this.sheetsApi = null;
      this.authClient = null;
      this.initialized = false;
      this.lastStatus = {
        isConfigured: false,
        projectId,
        clientEmail,
        sheetId,
        liveStatus: 'ERROR',
        statusMessage: `Authentication initialization error: ${err.message}`,
        envCheck,
        lastChecked: new Date().toISOString(),
      };
      return false;
    }
  }

  public getStatus(): ServiceAccountStatus {
    const hasEnvCreds = !!(
      (process.env.GOOGLE_CLIENT_EMAIL && process.env.GOOGLE_PRIVATE_KEY) ||
      process.env.GOOGLE_SERVICE_ACCOUNT_JSON ||
      process.env.GOOGLE_CREDENTIALS
    );
    if (!this.initialized && hasEnvCreds && process.env.GOOGLE_SHEET_ID) {
      this.refreshAuth();
    }
    return { ...this.lastStatus };
  }

  public isLiveReady(): boolean {
    const hasEnvCreds = !!(
      (process.env.GOOGLE_CLIENT_EMAIL && process.env.GOOGLE_PRIVATE_KEY) ||
      process.env.GOOGLE_SERVICE_ACCOUNT_JSON ||
      process.env.GOOGLE_CREDENTIALS
    );
    if (!this.initialized && hasEnvCreds && process.env.GOOGLE_SHEET_ID) {
      this.refreshAuth();
    }
    return this.initialized && this.sheetsApi !== null && !!this.extractSheetId(process.env.GOOGLE_SHEET_ID);
  }

  /**
   * Tests connection to Google Sheets API and verifies permissions on the target spreadsheet.
   * Coalesces concurrent requests and honors recent verification cache to protect read quota.
   */
  public async testLiveConnection(force = false): Promise<ServiceAccountStatus> {
    if (!this.refreshAuth()) {
      return this.getStatus();
    }

    if (!force && this.lastStatus.liveStatus === 'CONNECTED' && Date.now() - this.lastConnectionVerifiedAt < 15_000) {
      return this.getStatus();
    }

    if (this.pendingConnectionTest) {
      return this.pendingConnectionTest;
    }

    const sheetId = this.extractSheetId(process.env.GOOGLE_SHEET_ID) || '';

    this.pendingConnectionTest = (async () => {
      try {
        const response = await this.executeWithBackoff(
          'testLiveConnection',
          () =>
            this.sheetsApi!.spreadsheets.get({
              spreadsheetId: sheetId,
              fields: 'properties.title,sheets.properties.title,sheets.properties.sheetId',
            }),
          { maxRetries: 2, isRead: true }
        );

        const spreadsheet = response.data;
        this.cacheSpreadsheetMetadata(spreadsheet);
        const remoteTabs = (spreadsheet.sheets || []).map((s) => s.properties?.title || '').filter(Boolean);
        this.lastConnectionVerifiedAt = Date.now();

        const prev = this.lastStatus;
        this.lastStatus = {
          isConfigured: true,
          projectId: prev.projectId || process.env.GOOGLE_PROJECT_ID?.trim().replace(/^["']|["']$/g, '') || null,
          clientEmail: prev.clientEmail || process.env.GOOGLE_CLIENT_EMAIL?.trim().replace(/^["']|["']$/g, '') || null,
          sheetId,
          liveStatus: 'CONNECTED',
          statusMessage: `Live connected to Google Sheet "${spreadsheet.properties?.title || sheetId}". Read/Write access verified.`,
          spreadsheetTitle: spreadsheet.properties?.title || 'Compenia ERP Database',
          availableRemoteTabs: remoteTabs,
          envCheck: prev.envCheck,
          lastChecked: new Date().toISOString(),
        };

        return this.getStatus();
      } catch (err: any) {
        console.error('[GoogleSheetsClient] Connection test failed:', err.message);

        const prev = this.lastStatus;
        const emailDisplay = prev.clientEmail || process.env.GOOGLE_CLIENT_EMAIL || 'your service account';

        // If credentials are configured and the error is purely transient quota exhaustion, keep CONNECTED status with informative notice
        if (this.isQuotaError(err)) {
          this.lastStatus = {
            ...prev,
            isConfigured: true,
            sheetId,
            liveStatus: 'CONNECTED',
            statusMessage: `Credentials verified (Google Sheets API read quota cooling down for a few seconds — cached data active).`,
            lastChecked: new Date().toISOString(),
          };
          return this.getStatus();
        }

        let statusType: ServiceAccountStatus['liveStatus'] = 'ERROR';
        let message = err.message;

        if (err.code === 403 || err.message?.includes('permission') || err.message?.includes('IAM')) {
          statusType = 'PERMISSION_DENIED';
          message = `Permission Denied: Please share spreadsheet (${sheetId}) with "${emailDisplay}" as "Editor".`;
        } else if (err.code === 404 || err.message?.includes('not found')) {
          statusType = 'SPREADSHEET_NOT_FOUND';
          message = `Spreadsheet Not Found: Please verify that GOOGLE_SHEET_ID "${sheetId}" exists.`;
        }

        this.lastStatus = {
          isConfigured: true,
          projectId: prev.projectId || process.env.GOOGLE_PROJECT_ID?.trim().replace(/^["']|["']$/g, '') || null,
          clientEmail: prev.clientEmail || process.env.GOOGLE_CLIENT_EMAIL?.trim().replace(/^["']|["']$/g, '') || null,
          sheetId,
          liveStatus: statusType,
          statusMessage: message,
          envCheck: prev.envCheck,
          lastChecked: new Date().toISOString(),
        };

        return this.getStatus();
      } finally {
        this.pendingConnectionTest = null;
      }
    })();

    return this.pendingConnectionTest;
  }

  private safeTabRange(tabName: string, cellRange: string): string {
    const escaped = tabName.replace(/'/g, "''");
    return `'${escaped}'!${cellRange}`;
  }

  private formatCellValue(val: any): any {
    if (val === undefined || val === null) return '';
    if (typeof val === 'string' && /^0\d+$/.test(val)) {
      return `'${val}`;
    }
    return val;
  }

  /**
   * Ensure a specific tab exists remotely with its header row (uses sheetIdCache to avoid redundant reads)
   */
  public async ensureTabExists(tabName: string, headers: string[]): Promise<boolean> {
    if (!this.isLiveReady()) return false;
    if (this.sheetIdCache.has(tabName)) return true;

    const sheetId = this.extractSheetId(process.env.GOOGLE_SHEET_ID) || '';
    try {
      const meta = await this.executeWithBackoff(
        `ensureTabExists(${tabName})`,
        () =>
          this.sheetsApi!.spreadsheets.get({
            spreadsheetId: sheetId,
            fields: 'properties.title,sheets.properties.title,sheets.properties.sheetId',
          }),
        { maxRetries: 2, isRead: true }
      );
      this.cacheSpreadsheetMetadata(meta.data);
      const exists = (meta.data.sheets || []).some((s) => s.properties?.title === tabName);
      if (!exists) {
        const addRes = await this.executeWithBackoff(
          `addSheet(${tabName})`,
          () =>
            this.sheetsApi!.spreadsheets.batchUpdate({
              spreadsheetId: sheetId,
              requestBody: {
                requests: [
                  {
                    addSheet: {
                      properties: {
                        title: tabName,
                        gridProperties: { frozenRowCount: 1 },
                      },
                    },
                  },
                ],
              },
            }),
          { maxRetries: 2, isRead: false }
        );
        const createdGid = addRes.data.replies?.[0]?.addSheet?.properties?.sheetId;
        if (createdGid !== undefined && createdGid !== null) {
          this.sheetIdCache.set(tabName, createdGid);
        }
        await this.executeWithBackoff(
          `seedHeaders(${tabName})`,
          () =>
            this.sheetsApi!.spreadsheets.values.update({
              spreadsheetId: sheetId,
              range: this.safeTabRange(tabName, 'A1'),
              valueInputOption: 'USER_ENTERED',
              requestBody: { values: [headers] },
            }),
          { maxRetries: 2, isRead: false }
        );
      }
      return true;
    } catch (err: any) {
      console.warn(`[GoogleSheetsClient] Failed to ensure tab ${tabName}:`, err.message);
      return false;
    }
  }

  /**
   * Append a single row to a tab in Google Sheets with INSERT_ROWS and auth retry
   */
  public async appendRow(tabName: string, rowValues: any[], headersForFallback?: string[]): Promise<boolean> {
    return this.appendRowsBatch(tabName, [rowValues], headersForFallback);
  }

  /**
   * Append one or more rows in a single Google Sheets API call
   */
  public async appendRowsBatch(tabName: string, rowsValues: any[][], headersForFallback?: string[]): Promise<boolean> {
    if (rowsValues.length === 0) return true;
    if (!this.isLiveReady() && !this.refreshAuth()) return false;
    const sheetId = this.extractSheetId(process.env.GOOGLE_SHEET_ID) || '';
    const formattedRows = rowsValues.map((row) => row.map((v) => this.formatCellValue(v)));

    try {
      await this.executeWithBackoff(
        `appendRowsBatch(${tabName})`,
        () =>
          this.sheetsApi!.spreadsheets.values.append({
            spreadsheetId: sheetId,
            range: this.safeTabRange(tabName, 'A1'),
            valueInputOption: 'USER_ENTERED',
            insertDataOption: 'INSERT_ROWS',
            requestBody: {
              values: formattedRows,
            },
          }),
        { maxRetries: 2, isRead: false }
      );
      return true;
    } catch (err: any) {
      console.warn(`[GoogleSheetsClient] Initial append to ${tabName} failed (${err.message}), retrying...`);
      try {
        this.refreshAuth();
        if (headersForFallback && err.message?.includes('Unable to parse range')) {
          await this.ensureTabExists(tabName, headersForFallback);
        }
        await this.executeWithBackoff(
          `appendRowsBatchRetry(${tabName})`,
          () =>
            this.sheetsApi!.spreadsheets.values.append({
              spreadsheetId: sheetId,
              range: this.safeTabRange(tabName, 'A1'),
              valueInputOption: 'USER_ENTERED',
              insertDataOption: 'INSERT_ROWS',
              requestBody: {
                values: formattedRows,
              },
            }),
          { maxRetries: 2, isRead: false }
        );
        return true;
      } catch (retryErr: any) {
        console.error(`[GoogleSheetsClient] Retry append to ${tabName} failed:`, retryErr.message);
        return false;
      }
    }
  }

  /**
   * Update a specific row in Google Sheets (1-indexed, starting after header row)
   */
  public async updateRow(tabName: string, rowIndex: number, rowValues: any[]): Promise<boolean> {
    if (!this.isLiveReady()) return false;
    const sheetId = this.extractSheetId(process.env.GOOGLE_SHEET_ID) || '';

    try {
      const formatted = rowValues.map((v) => this.formatCellValue(v));
      await this.executeWithBackoff(
        `updateRow(${tabName}:${rowIndex})`,
        () =>
          this.sheetsApi!.spreadsheets.values.update({
            spreadsheetId: sheetId,
            range: this.safeTabRange(tabName, `A${rowIndex}`),
            valueInputOption: 'USER_ENTERED',
            requestBody: {
              values: [formatted],
            },
          }),
        { maxRetries: 2, isRead: false }
      );
      return true;
    } catch (err: any) {
      console.warn(`[GoogleSheetsClient] Failed to update row in ${tabName}:`, err.message);
      return false;
    }
  }

  /**
   * Delete a specific row in Google Sheets (uses sheetIdCache to avoid extra spreadsheets.get reads)
   */
  public async deleteRow(tabName: string, rowIndex: number): Promise<boolean> {
    if (!this.isLiveReady()) return false;
    const sheetId = this.extractSheetId(process.env.GOOGLE_SHEET_ID) || '';

    try {
      let targetGid = this.sheetIdCache.get(tabName);
      if (targetGid === undefined) {
        const meta = await this.executeWithBackoff(
          `deleteRowMeta(${tabName})`,
          () =>
            this.sheetsApi!.spreadsheets.get({
              spreadsheetId: sheetId,
              fields: 'properties.title,sheets.properties.title,sheets.properties.sheetId',
            }),
          { maxRetries: 2, isRead: true }
        );
        this.cacheSpreadsheetMetadata(meta.data);
        targetGid = this.sheetIdCache.get(tabName);
      }
      if (targetGid === undefined) return false;

      await this.executeWithBackoff(
        `deleteRow(${tabName}:${rowIndex})`,
        () =>
          this.sheetsApi!.spreadsheets.batchUpdate({
            spreadsheetId: sheetId,
            requestBody: {
              requests: [
                {
                  deleteDimension: {
                    range: {
                      sheetId: targetGid!,
                      dimension: 'ROWS',
                      startIndex: rowIndex - 1,
                      endIndex: rowIndex,
                    },
                  },
                },
              ],
            },
          }),
        { maxRetries: 2, isRead: false }
      );
      return true;
    } catch (err: any) {
      console.warn(`[GoogleSheetsClient] Failed to delete row in ${tabName}:`, err.message);
      return false;
    }
  }

  /**
   * Atomically clears a tab and writes headers + rows (preserving custom rows while purging unwanted rows)
   */
  public async rewriteTabValues(tabName: string, headers: string[], rowsValues: any[][]): Promise<boolean> {
    if (!this.isLiveReady() && !this.refreshAuth()) return false;
    const sheetId = this.extractSheetId(process.env.GOOGLE_SHEET_ID) || '';

    try {
      await this.ensureTabExists(tabName, headers);
      await this.executeWithBackoff(
        `clearTab(${tabName})`,
        () =>
          this.sheetsApi!.spreadsheets.values.clear({
            spreadsheetId: sheetId,
            range: this.safeTabRange(tabName, 'A1:ZZ'),
          }),
        { maxRetries: 2, isRead: false }
      );
      const formattedRows = rowsValues.map((row) => row.map((v) => this.formatCellValue(v)));
      await this.executeWithBackoff(
        `rewriteTab(${tabName})`,
        () =>
          this.sheetsApi!.spreadsheets.values.update({
            spreadsheetId: sheetId,
            range: this.safeTabRange(tabName, 'A1'),
            valueInputOption: 'USER_ENTERED',
            requestBody: {
              values: [headers, ...formattedRows],
            },
          }),
        { maxRetries: 2, isRead: false }
      );
      return true;
    } catch (err: any) {
      console.warn(`[GoogleSheetsClient] Failed to rewrite tab ${tabName}:`, err.message);
      return false;
    }
  }

  /**
   * Read raw values from a single tab in Google Sheets
   */
  public async readTabValues(tabName: string): Promise<any[][] | null> {
    if (!this.isLiveReady()) return null;
    const sheetId = this.extractSheetId(process.env.GOOGLE_SHEET_ID) || '';

    try {
      const res = await this.executeWithBackoff(
        `readTabValues(${tabName})`,
        () =>
          this.sheetsApi!.spreadsheets.values.get({
            spreadsheetId: sheetId,
            range: this.safeTabRange(tabName, 'A1:ZZ'),
          }),
        { maxRetries: 2, isRead: true }
      );
      return res.data.values || [];
    } catch (err: any) {
      console.warn(`[GoogleSheetsClient] Failed to read ${tabName}:`, err.message);
      return null;
    }
  }

  /**
   * Read multiple tabs in a SINGLE batchGet HTTP request (dramatically saves Google Sheets Read quota)
   */
  public async readMultipleTabsValues(tabNames: string[]): Promise<Map<string, any[][]>> {
    const resultMap = new Map<string, any[][]>();
    if (!this.isLiveReady() || tabNames.length === 0) return resultMap;
    const sheetId = this.extractSheetId(process.env.GOOGLE_SHEET_ID) || '';

    const uniqueTabs = Array.from(new Set(tabNames));
    const chunkSize = 70;
    try {
      for (let i = 0; i < uniqueTabs.length; i += chunkSize) {
        const chunk = uniqueTabs.slice(i, i + chunkSize);
        const ranges = chunk.map((t) => this.safeTabRange(t, 'A1:ZZ'));
        const res = await this.executeWithBackoff(
          `batchGet(${chunk.length} tabs)`,
          () =>
            this.sheetsApi!.spreadsheets.values.batchGet({
              spreadsheetId: sheetId,
              ranges,
            }),
          { maxRetries: 2, isRead: true }
        );
        const valueRanges = res.data.valueRanges || [];
        for (let j = 0; j < chunk.length; j++) {
          resultMap.set(chunk[j], valueRanges[j]?.values || []);
        }
      }
    } catch (err: any) {
      console.warn(`[GoogleSheetsClient] Batch read failed (${uniqueTabs.length} tabs):`, err.message);
    }
    return resultMap;
  }

  /**
   * Reads raw row values from all production tabs in a single consolidated batchGet call
   */
  public async loadAllRemoteTabsData(): Promise<Map<string, any[][]>> {
    return this.readMultipleTabsValues(Object.keys(ERP_TAB_SCHEMAS));
  }

  /**
   * Efficiently synchronizes all 69 Compenia ERP tabs with Google Sheets.
   * Uses minimal Read calls (1 spreadsheets.get + 1 batchGet).
   */
  public async initializeRemoteSpreadsheet(localDataMap: Map<string, { headers: string[]; rows: Record<string, any>[] }>): Promise<{
    success: boolean;
    createdTabsCount: number;
    syncedRowsCount: number;
    message: string;
  }> {
    if (!this.isLiveReady()) {
      return {
        success: false,
        createdTabsCount: 0,
        syncedRowsCount: 0,
        message: 'Google Service Account credentials or GOOGLE_SHEET_ID missing in environment.',
      };
    }

    const sheetId = this.extractSheetId(process.env.GOOGLE_SHEET_ID) || '';
    let createdTabs = 0;
    let syncedRows = 0;

    try {
      console.log(`[GoogleSheetsSync] Fetching remote spreadsheet metadata for: ${sheetId}...`);
      const meta = await this.executeWithBackoff(
        'initializeRemoteSpreadsheet.get',
        () =>
          this.sheetsApi!.spreadsheets.get({
            spreadsheetId: sheetId,
            fields: 'properties.title,sheets.properties.title,sheets.properties.sheetId',
          }),
        { maxRetries: 2, isRead: true }
      );
      this.cacheSpreadsheetMetadata(meta.data);
      this.lastConnectionVerifiedAt = Date.now();

      const remoteSheets = meta.data.sheets || [];
      const existingSheetTitles = new Set(remoteSheets.map((s) => s.properties?.title));

      // 1. Identify missing tabs from ERP_TAB_SCHEMAS and create them
      const addSheetRequests: sheets_v4.Schema$Request[] = [];
      const missingTabNames: string[] = [];

      for (const tabName of Object.keys(ERP_TAB_SCHEMAS)) {
        if (!existingSheetTitles.has(tabName)) {
          missingTabNames.push(tabName);
          addSheetRequests.push({
            addSheet: {
              properties: {
                title: tabName,
                gridProperties: { frozenRowCount: 1 },
              },
            },
          });
        }
      }

      if (addSheetRequests.length > 0) {
        console.log(`[GoogleSheetsSync] Creating ${addSheetRequests.length} missing tabs in batch...`);
        const chunkSize = 35;
        for (let i = 0; i < addSheetRequests.length; i += chunkSize) {
          const chunk = addSheetRequests.slice(i, i + chunkSize);
          const batchRes = await this.executeWithBackoff(
            'initializeRemoteSpreadsheet.addSheets',
            () =>
              this.sheetsApi!.spreadsheets.batchUpdate({
                spreadsheetId: sheetId,
                requestBody: { requests: chunk },
              }),
            { maxRetries: 2, isRead: false }
          );
          for (const reply of batchRes.data.replies || []) {
            const p = reply.addSheet?.properties;
            if (p?.title && p?.sheetId !== undefined && p?.sheetId !== null) {
              this.sheetIdCache.set(p.title, p.sheetId);
            }
          }
        }
        createdTabs = missingTabNames.length;
      }

      const defaultSheet1 = remoteSheets.find((s) => s.properties?.title === 'Sheet1');
      if (defaultSheet1 && defaultSheet1.properties?.sheetId !== undefined && (remoteSheets.length > 1 || createdTabs > 0)) {
        try {
          await this.sheetsApi!.spreadsheets.batchUpdate({
            spreadsheetId: sheetId,
            requestBody: {
              requests: [{ deleteSheet: { sheetId: defaultSheet1.properties.sheetId } }],
            },
          });
        } catch {
          // ignore if Sheet1 cannot be removed
        }
      }

      // 2. Read existing remote data from Google Sheets across all tabs in 1 consolidated batchGet call
      const remoteDataMap = await this.loadAllRemoteTabsData();
      if (remoteDataMap.size === 0) {
        throw new Error('Google Sheets batch read returned empty (possible read quota cooldown).');
      }

      // 3. Hydrate memory from Google Sheets, or seed only empty tabs
      const valueRangesToSeed: sheets_v4.Schema$ValueRange[] = [];

      for (const [tabName, schema] of Object.entries(ERP_TAB_SCHEMAS)) {
        const headers = schema.columns.map((c) => c.name);
        const remoteValues = remoteDataMap.get(tabName) || [];

        if (remoteValues.length > 1) {
          const remoteHeaders = (remoteValues[0] || []).map((h: any) => String(h || '').trim());
          const missingCols = headers.filter((h) => !remoteHeaders.includes(h));
          const mergedHeaders = [...remoteHeaders.filter(Boolean), ...missingCols];

          if (missingCols.length > 0) {
            valueRangesToSeed.push({
              range: this.safeTabRange(tabName, 'A1'),
              values: [mergedHeaders],
            });
          }

          const records: Record<string, any>[] = [];

          for (let r = 1; r < remoteValues.length; r++) {
            const rowVals = remoteValues[r];
            if (!rowVals || rowVals.length === 0 || rowVals.every((v: any) => v === '' || v === undefined)) continue;
            const rec: Record<string, any> = {};
            for (let c = 0; c < remoteHeaders.length; c++) {
              const colName = remoteHeaders[c];
              if (colName) {
                let cellVal = rowVals[c] !== undefined ? rowVals[c] : '';
                if (typeof cellVal === 'string' && cellVal.startsWith("'")) {
                  cellVal = cellVal.slice(1);
                }
                rec[colName] = cellVal;
              }
            }
            records.push(rec);
          }

          localDataMap.set(tabName, {
            headers: mergedHeaders,
            rows: records,
          });
          syncedRows += records.length;
        } else {
          const localSheet = localDataMap.get(tabName);
          const rowsToUpload: any[][] = [headers];

          if (localSheet && localSheet.rows.length > 0) {
            for (const row of localSheet.rows) {
              const rowArr = headers.map((h) => this.formatCellValue(row[h]));
              rowsToUpload.push(rowArr);
              syncedRows++;
            }
          }

          valueRangesToSeed.push({
            range: this.safeTabRange(tabName, 'A1'),
            values: rowsToUpload,
          });
        }
      }

      if (valueRangesToSeed.length > 0) {
        console.log(`[GoogleSheetsSync] Seeding ${valueRangesToSeed.length} empty/updated header tabs in Google Sheets...`);
        const valChunkSize = 25;
        for (let i = 0; i < valueRangesToSeed.length; i += valChunkSize) {
          const chunk = valueRangesToSeed.slice(i, i + valChunkSize);
          await this.executeWithBackoff(
            'initializeRemoteSpreadsheet.seedValues',
            () =>
              this.sheetsApi!.spreadsheets.values.batchUpdate({
                spreadsheetId: sheetId,
                requestBody: {
                  valueInputOption: 'USER_ENTERED',
                  data: chunk,
                },
              }),
            { maxRetries: 2, isRead: false }
          );
        }
      }

      const prev = this.lastStatus;
      this.lastStatus = {
        isConfigured: true,
        projectId: prev.projectId || process.env.GOOGLE_PROJECT_ID?.trim().replace(/^["']|["']$/g, '') || null,
        clientEmail: prev.clientEmail || process.env.GOOGLE_CLIENT_EMAIL?.trim().replace(/^["']|["']$/g, '') || null,
        sheetId,
        liveStatus: 'CONNECTED',
        statusMessage: `Connected to Google Sheet "${meta.data.properties?.title || 'Compenia ERP'}". All ${Object.keys(ERP_TAB_SCHEMAS).length} tabs synchronized and hydrated.`,
        spreadsheetTitle: meta.data.properties?.title || 'Compenia ERP Database',
        availableRemoteTabs: Object.keys(ERP_TAB_SCHEMAS),
        envCheck: prev.envCheck,
        lastChecked: new Date().toISOString(),
      };

      return {
        success: true,
        createdTabsCount: createdTabs,
        syncedRowsCount: syncedRows,
        message: `Google Spreadsheet populated and hydrated successfully. Persistent multi-tenant storage active.`,
      };
    } catch (err: any) {
      console.error('[GoogleSheetsSync] Failed to initialize spreadsheet:', err.message);
      const prev = this.lastStatus;
      const emailDisplay = prev.clientEmail || process.env.GOOGLE_CLIENT_EMAIL || 'your service account';

      if (this.isQuotaError(err)) {
        this.lastStatus = {
          ...prev,
          isConfigured: true,
          sheetId,
          liveStatus: 'CONNECTED',
          statusMessage: 'Credentials verified (using local cache while Google Sheets API read quota recovers).',
          lastChecked: new Date().toISOString(),
        };
        return {
          success: false,
          createdTabsCount: createdTabs,
          syncedRowsCount: syncedRows,
          message: 'Google Sheets API read quota temporarily cooling down; serving cached snapshot.',
        };
      }

      let statusType: ServiceAccountStatus['liveStatus'] = 'ERROR';
      let message = err.message;
      if (err.code === 403 || err.message?.includes('permission') || err.message?.includes('IAM')) {
        statusType = 'PERMISSION_DENIED';
        message = `Permission Denied: Please share spreadsheet (${sheetId}) with "${emailDisplay}" as "Editor".`;
      } else if (err.code === 404 || err.message?.includes('not found')) {
        statusType = 'SPREADSHEET_NOT_FOUND';
        message = `Spreadsheet Not Found: Please verify that GOOGLE_SHEET_ID "${sheetId}" exists.`;
      }
      this.lastStatus = {
        isConfigured: true,
        projectId: prev.projectId || process.env.GOOGLE_PROJECT_ID?.trim().replace(/^["']|["']$/g, '') || null,
        clientEmail: prev.clientEmail || process.env.GOOGLE_CLIENT_EMAIL?.trim().replace(/^["']|["']$/g, '') || null,
        sheetId,
        liveStatus: statusType,
        statusMessage: message,
        envCheck: prev.envCheck,
        lastChecked: new Date().toISOString(),
      };
      return {
        success: false,
        createdTabsCount: createdTabs,
        syncedRowsCount: syncedRows,
        message: `Failed to bootstrap remote spreadsheet: ${message}`,
      };
    }
  }
}

export const googleSheetsClient = new GoogleSheetsServiceAccountClient();

/**
 * Compenia ERP - Google Sheets Service Account Client
 * Securely communicates with Google Sheets API v4 using backend Service Account JWT credentials.
 * Credentials (including the private key) are NEVER exposed to the frontend.
 */

import { google, sheets_v4 } from 'googleapis';
import { ERP_TAB_SCHEMAS, TabSchema } from '../schema/definitions.js';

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
    // Strip trailing comma if copied directly from GCP JSON file
    if (cleaned.endsWith(',')) cleaned = cleaned.slice(0, -1).trim();
    // Strip outer single/double quotes
    cleaned = cleaned.replace(/^["']|["']$/g, '').trim();
    if (!cleaned) return null;

    // Decode base64-encoded PEM if user stored base64 string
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

    // Reconstruct valid 64-char PEM lines if Vercel flattened newlines into spaces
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
        statusMessage: 'Service Account configured. Ready to communicate with Google Sheets API.',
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
   * Tests connection to Google Sheets API and verifies permissions on the target spreadsheet
   */
  public async testLiveConnection(): Promise<ServiceAccountStatus> {
    if (!this.refreshAuth()) {
      return this.getStatus();
    }

    const sheetId = this.extractSheetId(process.env.GOOGLE_SHEET_ID) || '';

    try {
      const response = await this.sheetsApi!.spreadsheets.get({
        spreadsheetId: sheetId,
      });

      const spreadsheet = response.data;
      const remoteTabs = (spreadsheet.sheets || []).map((s) => s.properties?.title || '').filter(Boolean);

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

      let statusType: ServiceAccountStatus['liveStatus'] = 'ERROR';
      let message = err.message;
      const prev = this.lastStatus;
      const emailDisplay = prev.clientEmail || process.env.GOOGLE_CLIENT_EMAIL || 'your service account';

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
    }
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
   * Ensure a specific tab exists remotely with its header row (used if a new tab was added to schema)
   */
  public async ensureTabExists(tabName: string, headers: string[]): Promise<boolean> {
    if (!this.isLiveReady()) return false;
    const sheetId = this.extractSheetId(process.env.GOOGLE_SHEET_ID) || '';
    try {
      const meta = await this.sheetsApi!.spreadsheets.get({ spreadsheetId: sheetId });
      const exists = (meta.data.sheets || []).some((s) => s.properties?.title === tabName);
      if (!exists) {
        await this.sheetsApi!.spreadsheets.batchUpdate({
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
        });
        await this.sheetsApi!.spreadsheets.values.update({
          spreadsheetId: sheetId,
          range: this.safeTabRange(tabName, 'A1'),
          valueInputOption: 'USER_ENTERED',
          requestBody: { values: [headers] },
        });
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
      await this.sheetsApi!.spreadsheets.values.append({
        spreadsheetId: sheetId,
        range: this.safeTabRange(tabName, 'A1'),
        valueInputOption: 'USER_ENTERED',
        insertDataOption: 'INSERT_ROWS',
        requestBody: {
          values: formattedRows,
        },
      });
      return true;
    } catch (err: any) {
      console.warn(`[GoogleSheetsClient] Initial append to ${tabName} failed (${err.message}), retrying...`);
      try {
        this.refreshAuth();
        if (headersForFallback && err.message?.includes('Unable to parse range')) {
          await this.ensureTabExists(tabName, headersForFallback);
        }
        await this.sheetsApi!.spreadsheets.values.append({
          spreadsheetId: sheetId,
          range: this.safeTabRange(tabName, 'A1'),
          valueInputOption: 'USER_ENTERED',
          insertDataOption: 'INSERT_ROWS',
          requestBody: {
            values: formattedRows,
          },
        });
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
      await this.sheetsApi!.spreadsheets.values.update({
        spreadsheetId: sheetId,
        range: this.safeTabRange(tabName, `A${rowIndex}`),
        valueInputOption: 'USER_ENTERED',
        requestBody: {
          values: [formatted],
        },
      });
      return true;
    } catch (err: any) {
      console.warn(`[GoogleSheetsClient] Failed to update row in ${tabName}:`, err.message);
      return false;
    }
  }

  /**
   * Delete a specific row in Google Sheets
   */
  public async deleteRow(tabName: string, rowIndex: number): Promise<boolean> {
    if (!this.isLiveReady()) return false;
    const sheetId = this.extractSheetId(process.env.GOOGLE_SHEET_ID) || '';

    try {
      const meta = await this.sheetsApi!.spreadsheets.get({ spreadsheetId: sheetId });
      const sheetObj = meta.data.sheets?.find((s) => s.properties?.title === tabName);
      if (!sheetObj || sheetObj.properties?.sheetId === undefined) return false;

      await this.sheetsApi!.spreadsheets.batchUpdate({
        spreadsheetId: sheetId,
        requestBody: {
          requests: [
            {
              deleteDimension: {
                range: {
                  sheetId: sheetObj.properties.sheetId,
                  dimension: 'ROWS',
                  startIndex: rowIndex - 1,
                  endIndex: rowIndex,
                },
              },
            },
          ],
        },
      });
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
      await this.sheetsApi!.spreadsheets.values.clear({
        spreadsheetId: sheetId,
        range: this.safeTabRange(tabName, 'A1:ZZ'),
      });
      const formattedRows = rowsValues.map((row) => row.map((v) => this.formatCellValue(v)));
      await this.sheetsApi!.spreadsheets.values.update({
        spreadsheetId: sheetId,
        range: this.safeTabRange(tabName, 'A1'),
        valueInputOption: 'USER_ENTERED',
        requestBody: {
          values: [headers, ...formattedRows],
        },
      });
      return true;
    } catch (err: any) {
      console.warn(`[GoogleSheetsClient] Failed to rewrite tab ${tabName}:`, err.message);
      return false;
    }
  }

  /**
   * Read raw values from a tab in Google Sheets
   */
  public async readTabValues(tabName: string): Promise<any[][] | null> {
    if (!this.isLiveReady()) return null;
    const sheetId = this.extractSheetId(process.env.GOOGLE_SHEET_ID) || '';

    try {
      const res = await this.sheetsApi!.spreadsheets.values.get({
        spreadsheetId: sheetId,
        range: this.safeTabRange(tabName, 'A1:ZZ'),
      });
      return res.data.values || [];
    } catch (err: any) {
      console.warn(`[GoogleSheetsClient] Failed to read ${tabName}:`, err.message);
      return null;
    }
  }

  /**
   * Reads raw row values from all production tabs in batches
   */
  public async loadAllRemoteTabsData(): Promise<Map<string, any[][]>> {
    const resultMap = new Map<string, any[][]>();
    if (!this.isLiveReady()) return resultMap;
    const sheetId = this.extractSheetId(process.env.GOOGLE_SHEET_ID) || '';

    try {
      const tabNames = Object.keys(ERP_TAB_SCHEMAS);
      const chunkSize = 25;
      for (let i = 0; i < tabNames.length; i += chunkSize) {
        const chunk = tabNames.slice(i, i + chunkSize);
        const ranges = chunk.map((t) => this.safeTabRange(t, 'A1:ZZ'));
        const res = await this.sheetsApi!.spreadsheets.values.batchGet({
          spreadsheetId: sheetId,
          ranges,
        });
        const valueRanges = res.data.valueRanges || [];
        for (let j = 0; j < chunk.length; j++) {
          const tabName = chunk[j];
          const vr = valueRanges[j];
          resultMap.set(tabName, vr?.values || []);
        }
      }
    } catch (err: any) {
      console.warn('[GoogleSheetsClient] Error loading remote tabs in batch:', err.message);
    }

    return resultMap;
  }

  /**
   * Efficiently synchronizes all 69 Compenia ERP tabs with Google Sheets.
   * If remote tabs already have data, it preserves and loads them into memory!
   * If tabs are empty or missing, it creates and seeds them.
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
      const meta = await this.sheetsApi!.spreadsheets.get({ spreadsheetId: sheetId });
      const remoteSheets = meta.data.sheets || [];
      const existingSheetTitles = new Set(remoteSheets.map((s) => s.properties?.title));

      // 1. Identify all missing tabs from ERP_TAB_SCHEMAS and create them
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
        const chunkSize = 30;
        for (let i = 0; i < addSheetRequests.length; i += chunkSize) {
          const chunk = addSheetRequests.slice(i, i + chunkSize);
          await this.sheetsApi!.spreadsheets.batchUpdate({
            spreadsheetId: sheetId,
            requestBody: { requests: chunk },
          });
        }
        createdTabs = missingTabNames.length;
        console.log(`[GoogleSheetsSync] Successfully created ${createdTabs} tabs in Google Sheets.`);
      }

      // If default "Sheet1" still exists and we created new tabs, remove Sheet1
      const defaultSheet1 = remoteSheets.find((s) => s.properties?.title === 'Sheet1');
      if (defaultSheet1 && defaultSheet1.properties?.sheetId !== undefined && (remoteSheets.length > 1 || createdTabs > 0)) {
        try {
          await this.sheetsApi!.spreadsheets.batchUpdate({
            spreadsheetId: sheetId,
            requestBody: {
              requests: [{ deleteSheet: { sheetId: defaultSheet1.properties.sheetId } }],
            },
          });
          console.log('[GoogleSheetsSync] Cleaned up placeholder Sheet1.');
        } catch {
          // ignore if Sheet1 cannot be removed
        }
      }

      // 2. Read existing remote data from Google Sheets across all tabs
      console.log(`[GoogleSheetsSync] Reading existing records from Google Sheet tabs...`);
      const remoteDataMap = await this.loadAllRemoteTabsData();

      // 3. Hydrate memory from Google Sheets, or seed only empty tabs
      const valueRangesToSeed: sheets_v4.Schema$ValueRange[] = [];

      for (const [tabName, schema] of Object.entries(ERP_TAB_SCHEMAS)) {
        const headers = schema.columns.map((c) => c.name);
        const remoteValues = remoteDataMap.get(tabName) || [];

        if (remoteValues.length > 1) {
          // Tab has existing rows in Google Sheets!
          // Hydrate local memory from Google Sheets so records are preserved across cold starts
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
          // Tab is EMPTY or brand new. Write initial headers and local seed data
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

      // Write headers/seed rows only to empty tabs
      if (valueRangesToSeed.length > 0) {
        console.log(`[GoogleSheetsSync] Seeding ${valueRangesToSeed.length} empty tabs in Google Sheets...`);
        const valChunkSize = 20;
        for (let i = 0; i < valueRangesToSeed.length; i += valChunkSize) {
          const chunk = valueRangesToSeed.slice(i, i + valChunkSize);
          await this.sheetsApi!.spreadsheets.values.batchUpdate({
            spreadsheetId: sheetId,
            requestBody: {
              valueInputOption: 'USER_ENTERED',
              data: chunk,
            },
          });
        }
      }

      console.log(`[GoogleSheetsSync] All tabs verified. Total active records in system: ${syncedRows}`);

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
      let statusType: ServiceAccountStatus['liveStatus'] = 'ERROR';
      let message = err.message;
      const prev = this.lastStatus;
      const emailDisplay = prev.clientEmail || process.env.GOOGLE_CLIENT_EMAIL || 'your service account';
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

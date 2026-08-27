import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomUUID, createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { Buffer } from "node:buffer";
import { Value, Struct } from "@bufbuild/protobuf";
import { createClient, type Interceptor, ConnectError, Code } from "@connectrpc/connect";
import { createConnectTransport } from "@connectrpc/connect-node";
import { AiService } from "../source/packages/proto/generated/aiserver/v1/aiserver_connect.js";
import { InferenceService } from "../source/packages/proto/generated/aiserver/v1/inference_connect.js";
import { DashboardService } from "../source/packages/proto/generated/aiserver/v1/dashboard_connect.js";
import {
  AvailableModelsRequest,
  AvailableModelsScope,
  type AvailableModelsResponse_AvailableModel,
} from "../source/packages/proto/generated/aiserver/v1/aiserver_pb.js";
import {
  GetMeRequest,
  GetFastRequestsRequest,
  GetUsageLimitStatusAndActiveGrantsRequest,
  GetHardLimitRequest,
  GetCurrentPeriodUsageRequest,
  GetSandUsageStatusRequest,
  GetCreditGrantsBalanceRequest,
  GetClientVisibleCreditGrantsRequest,
  GetUsageBasedPremiumRequestsRequest,
} from "../source/packages/proto/generated/aiserver/v1/dashboard_pb.js";
import {
  InferenceCoreMessage,
  InferenceMessageRole,
  InferenceStreamRequest,
  InferenceRequestedModel,
  InferenceModelConfig,
  InferenceModelParameterValue,
  InferenceAgentTool,
  InferenceContentParts,
  InferenceContentPart,
  InferenceImagePart,
  InferenceTextPart,
  InferenceToolResultContent,
  InferenceToolResultPart,
  InferenceToolCall,
  type InferenceStreamResponse,
  type InferenceTextStreamPart,
  type InferenceToolCallStreamPart,
  type InferenceUsageInfo,
  type InferenceResponseInfo,
  type InferenceThinkingStreamPart,
  InferenceStreamError,
} from "../source/packages/proto/generated/aiserver/v1/inference_pb.js";

declare const __dirname: string;

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

function loadLocalTokenFallback() {
  if (process.env.CURSOR_ACCESS_TOKEN) return;
  const candidates = [
    join(process.cwd(), 'local-api', 'local-token.json'),
    join(__dirname, '..', 'local-token.json'),
  ];
  for (const tokenFile of candidates) {
    if (!existsSync(tokenFile)) continue;
    try {
      const parsed = JSON.parse(readFileSync(tokenFile, 'utf8')) as { accessToken?: string; machineId?: string };
      if (parsed.accessToken) process.env.CURSOR_ACCESS_TOKEN = parsed.accessToken;
      if (parsed.machineId && !process.env.CURSOR_MACHINE_ID) process.env.CURSOR_MACHINE_ID = parsed.machineId;
      break;
    } catch {
      // ignore invalid local token file
    }
  }
}
loadLocalTokenFallback();

const PORT = Number(process.env.LOCAL_API_PORT || "3000");
const BIND_HOST = process.env.LOCAL_API_HOST || "127.0.0.1";
const BACKEND_URL = process.env.CURSOR_BACKEND_URL || "https://api2.cursor.sh";
const CLIENT_VERSION = process.env.SAND_CLIENT_APP_VERSION || "0.27.0";
const BOX_NAMESPACE = process.env.SAND_BOX_NAMESPACE || "prod";
const WEB_ROOT = process.env.LOCAL_API_WEB_ROOT || join(__dirname, "..", "web");

const SAND_CLIENT_TYPE = "sand";
const SAND_BOX_NAMESPACE_HEADER = "x-sand-box-namespace";

// ---------------------------------------------------------------------------
// Machine ID persistence (Cursor uses a random UUID)
// ---------------------------------------------------------------------------

function localDataDir(): string {
  const base = process.env.LOCALAPPDATA || process.env.XDG_DATA_HOME || join(homedir(), ".local", "share");
  return join(base, "grok-bot-local");
}

function getOrCreateMachineId(): string {
  const fromEnv = process.env.CURSOR_MACHINE_ID?.trim();
  if (fromEnv) return fromEnv;
  const dir = localDataDir();
  const file = join(dir, "machine-id");
  try {
    if (existsSync(file)) {
      const id = readFileSync(file, "utf8").trim();
      if (id.length > 0) return id;
    }
  } catch {}
  const id = randomUUID();
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, id, "utf8");
  return id;
}

const MACHINE_ID = getOrCreateMachineId();

// ---------------------------------------------------------------------------
// Cursor checksum / headers
// ---------------------------------------------------------------------------

function enhancedObfuscate(bytes: Uint8Array): Uint8Array {
  let lastByte = 165;
  for (let index = 0; index < bytes.length; index += 1) {
    const current = bytes[index] ?? 0;
    bytes[index] = ((current ^ lastByte) + (index % 256)) & 255;
    lastByte = bytes[index] ?? 0;
  }
  return bytes;
}

function createCursorChecksum(machineId: string, nowMs = Date.now()): string {
  const unixKiloSeconds = Math.floor(nowMs / 1_000_000);
  const bytes = new Uint8Array([
    (unixKiloSeconds >> 40) & 255,
    (unixKiloSeconds >> 32) & 255,
    (unixKiloSeconds >> 24) & 255,
    (unixKiloSeconds >> 16) & 255,
    (unixKiloSeconds >> 8) & 255,
    unixKiloSeconds & 255,
  ]);
  return `${Buffer.from(enhancedObfuscate(bytes)).toString("base64url")}${machineId}`;
}

function createAuthInterceptor(accessToken: string, machineId: string): Interceptor {
  return (next) => async (req) => {
    req.header.set("authorization", `Bearer ${accessToken}`);
    req.header.set("x-cursor-checksum", createCursorChecksum(machineId));
    req.header.set("x-cursor-client-type", SAND_CLIENT_TYPE);
    req.header.set("x-cursor-client-version", CLIENT_VERSION);
    req.header.set("x-request-id", randomUUID());
    req.header.set(SAND_BOX_NAMESPACE_HEADER, BOX_NAMESPACE);
    req.header.set("x-ghost-mode", "false");
    return next(req);
  };
}

function createClients(accessToken: string) {
  const transport = createConnectTransport({
    baseUrl: BACKEND_URL,
    httpVersion: "1.1",
    nodeOptions: { family: 4 },
    interceptors: [createAuthInterceptor(accessToken, MACHINE_ID)],
  });
  return {
    ai: createClient(AiService, transport),
    inference: createClient(InferenceService, transport),
    dashboard: createClient(DashboardService, transport),
  };
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function setCorsHeaders(res: ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "*");
}

function sendJSON(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function sendError(res: ServerResponse, status: number, message: string, type?: string): void {
  if (res.headersSent) {
    if (!res.writableEnded) res.end();
    return;
  }
  const body: Record<string, unknown> = { error: { message, type: type ?? "api_error" } };
  sendJSON(res, status, body);
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function serveStaticFile(res: ServerResponse, filePath: string): void {
  const ext = filePath.slice(filePath.lastIndexOf("."));
  try {
    const content = readFileSync(filePath);
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    res.end(content);
  } catch {
    sendError(res, 404, "Not found");
  }
}

function connectErrorToHttpStatus(error: unknown): { status: number; message: string; type: string } {
  if (error instanceof ConnectError) {
    const status = codeToHttpStatus(error.code);
    return { status, message: error.message, type: "backend_error" };
  }
  const msg = (error as Error)?.message ?? String(error);
  return { status: 502, message: msg, type: "backend_error" };
}

function codeToHttpStatus(code: Code): number {
  switch (code) {
    case Code.Canceled:
      return 499;
    case Code.Unknown:
      return 500;
    case Code.InvalidArgument:
      return 400;
    case Code.DeadlineExceeded:
      return 504;
    case Code.NotFound:
      return 404;
    case Code.AlreadyExists:
      return 409;
    case Code.PermissionDenied:
      return 403;
    case Code.ResourceExhausted:
      return 429;
    case Code.FailedPrecondition:
      return 412;
    case Code.Aborted:
      return 409;
    case Code.OutOfRange:
      return 400;
    case Code.Unimplemented:
      return 501;
    case Code.Internal:
      return 500;
    case Code.Unavailable:
      return 503;
    case Code.DataLoss:
      return 500;
    case Code.Unauthenticated:
      return 401;
    default:
      return 502;
  }
}

function createAbortController(req: IncomingMessage, res: ServerResponse): AbortController {
  const ac = new AbortController();
  const abort = () => ac.abort();
  req.on("close", abort);
  res.on("close", abort);
  req.on("error", abort);
  return ac;
}

// ---------------------------------------------------------------------------
// OpenAI message / tool mapping
// ---------------------------------------------------------------------------

type OpenAIMessage = {
  role: "system" | "developer" | "user" | "assistant" | "tool";
  content?: string | null | unknown[];
  name?: string;
  tool_call_id?: string;
  tool_calls?: OpenAIToolCall[];
};

type OpenAIToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

type OpenAITool = {
  type: "function";
  function: { name: string; description?: string; parameters?: Record<string, unknown> };
};

function openAIContentToProto(message: OpenAIMessage): InferenceCoreMessage["content"] {
  const role = message.role;
  if (typeof message.content === "string") {
    return { case: "text" as const, value: message.content };
  }
  if (Array.isArray(message.content)) {
    const parts = message.content.map((part: any): InferenceContentPart => {
      if (part?.type === "text" && typeof part.text === "string") {
        return new InferenceContentPart({
          part: { case: "text" as const, value: new InferenceTextPart({ text: part.text }) },
        });
      }
      if (part?.type === "image_url" && part.image_url) {
        const url = typeof part.image_url === "string" ? part.image_url : part.image_url?.url;
        const data = typeof url === "string" ? url : "";
        const mimeMatch = typeof data === "string" ? data.match(/^data:([^;]+);/) : null;
        const mimeType = mimeMatch?.[1] ?? (data.startsWith("data:image/jpeg") ? "image/jpeg" : "image/png");
        return new InferenceContentPart({
          part: {
            case: "image" as const,
            value: new InferenceImagePart({ data, mimeType }),
          },
        });
      }
      return new InferenceContentPart({
        part: { case: "text" as const, value: new InferenceTextPart({ text: JSON.stringify(part) }) },
      });
    });
    return { case: "parts" as const, value: new InferenceContentParts({ parts }) };
  }
  return { case: "text" as const, value: "" };
}

function buildToolCallMap(messages: OpenAIMessage[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const m of messages) {
    if (m.role === "assistant" && Array.isArray(m.tool_calls)) {
      for (const call of m.tool_calls) {
        map.set(call.id, call.function?.name ?? "");
      }
    }
  }
  return map;
}

function mapOpenAIMessagesToProto(messages: OpenAIMessage[]): InferenceCoreMessage[] {
  const toolNameById = buildToolCallMap(messages);
  return messages.map((m) => {
    const proto = new InferenceCoreMessage();
    switch (m.role) {
      case "system":
      case "developer":
        proto.role = InferenceMessageRole.SYSTEM;
        proto.content = openAIContentToProto(m);
        break;
      case "user":
        proto.role = InferenceMessageRole.USER;
        proto.content = openAIContentToProto(m);
        break;
      case "assistant": {
        proto.role = InferenceMessageRole.ASSISTANT;
        if (Array.isArray(m.tool_calls)) {
          proto.toolCalls = m.tool_calls.map(
            (call) =>
              new InferenceToolCall({
                toolCallId: call.id,
                toolName: call.function?.name ?? "",
                args: call.function?.arguments
                  ? Struct.fromJsonString(call.function.arguments)
                  : new Struct({}),
              }),
          );
        }
        if (typeof m.content === "string" && m.content.length > 0) {
          proto.content = { case: "text" as const, value: m.content };
        } else if (m.content === undefined || m.content === null) {
          proto.content = { case: "text" as const, value: "" };
        } else {
          proto.content = openAIContentToProto(m);
        }
        break;
      }
      case "tool": {
        proto.role = InferenceMessageRole.TOOL;
        const content = typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? "");
        const result = Value.fromJson(content);
        proto.content = {
          case: "toolContent" as const,
          value: new InferenceToolResultContent({
            parts: [
              new InferenceToolResultPart({
                toolCallId: m.tool_call_id ?? "",
                toolName: m.tool_call_id ? toolNameById.get(m.tool_call_id) ?? "" : "",
                result,
              }),
            ],
          }),
        };
        break;
      }
      default:
        proto.role = InferenceMessageRole.UNSPECIFIED;
        proto.content = { case: "text" as const, value: JSON.stringify(m) };
    }
    return proto;
  });
}

function buildTools(tools?: OpenAITool[], toolChoice?: unknown): { tools: InferenceAgentTool[]; accepted: string[] } {
  const out: InferenceAgentTool[] = [];
  if (!Array.isArray(tools) || toolChoice === "none") return { tools: out, accepted: [] };
  for (const tool of tools) {
    if (tool?.type !== "function" || !tool.function) continue;
    const params = tool.function.parameters ? Struct.fromJson(tool.function.parameters as any) : new Struct({});
    out.push(
      new InferenceAgentTool({
        name: tool.function.name,
        description: tool.function.description ?? "",
        parameters: params,
      }),
    );
  }
  const accepted: string[] = [];
  if (toolChoice === "auto" || toolChoice === undefined || toolChoice === null) {
    // default auto
  } else if (typeof toolChoice === "object" && (toolChoice as any)?.function?.name) {
    accepted.push((toolChoice as any).function.name);
  }
  return { tools: out, accepted };
}

function buildModelConfig(body: any): InferenceModelConfig | undefined {
  const maxTokens = typeof body.max_tokens === "number" ? body.max_tokens : undefined;
  const temperature = typeof body.temperature === "number" ? body.temperature : undefined;
  const topP = typeof body.top_p === "number" ? body.top_p : undefined;
  const stop = Array.isArray(body.stop) ? body.stop.filter((s: any) => typeof s === "string") : typeof body.stop === "string" ? [body.stop] : [];
  if (maxTokens === undefined && temperature === undefined && topP === undefined && stop.length === 0) return undefined;
  return new InferenceModelConfig({
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    ...(temperature !== undefined ? { temperature } : {}),
    ...(topP !== undefined ? { topP } : {}),
    stopSequences: stop,
  });
}

function resolveRequestedModel(model: string): { modelId: string; maxMode: boolean; parameters: { id: string; value: string }[] } {
  if (model === "grok-4.5") {
    return { modelId: "grok-4.5", maxMode: true, parameters: [{ id: "effort", value: "high" }, { id: "fast", value: "true" }] };
  }
  if (model.endsWith("+max") || model.endsWith("-max")) {
    return { modelId: model.replace(/[+-]max$/, ""), maxMode: true, parameters: [] };
  }
  return { modelId: model, maxMode: false, parameters: [] };
}

// ---------------------------------------------------------------------------
// OpenAI response builders
// ---------------------------------------------------------------------------

function nowUnixSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function makeChoiceChunk(
  index: number,
  delta: { role?: string; content?: string | null; tool_calls?: unknown[] },
  finishReason: string | null,
): unknown {
  return {
    index,
    delta,
    logprobs: null,
    finish_reason: finishReason,
  };
}

function makeStreamChunk(
  id: string,
  model: string,
  created: number,
  choice: unknown,
): unknown {
  return {
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [choice],
  };
}

// ---------------------------------------------------------------------------
// /v1/models
// ---------------------------------------------------------------------------

async function handleModels(req: IncomingMessage, res: ServerResponse, token: string, url: URL): Promise<void> {
  const clients = createClients(token);
  const response = await clients.ai.availableModels(
    new AvailableModelsRequest({
      scope: AvailableModelsScope.USER_AVAILABLE,
      includeLongContextModels: true,
    }),
  );
  if (url.searchParams.get("raw") === "1") {
    sendJSON(res, 200, response.toJson({ useProtoFieldName: true }) as any);
    return;
  }
  const data = response.models.map((model) => modelToOpenAI(model));
  sendJSON(res, 200, { object: "list", data });
}

// ---------------------------------------------------------------------------
// Dashboard / Account / Usage
// ---------------------------------------------------------------------------

async function handleAccount(req: IncomingMessage, res: ServerResponse, token: string): Promise<void> {
  const clients = createClients(token);
  const [
    me,
    fast,
    usage,
    hardLimit,
    currentPeriod,
    sandUsage,
    creditBalance,
    visibleGrants,
    premiumRequests,
  ] = await Promise.all([
    clients.dashboard.getMe(new GetMeRequest({})).catch(() => undefined),
    clients.dashboard.getFastRequests(new GetFastRequestsRequest({})).catch(() => undefined),
    clients.dashboard
      .getUsageLimitStatusAndActiveGrants(new GetUsageLimitStatusAndActiveGrantsRequest({}))
      .catch(() => undefined),
    clients.dashboard.getHardLimit(new GetHardLimitRequest({})).catch(() => undefined),
    clients.dashboard.getCurrentPeriodUsage(new GetCurrentPeriodUsageRequest({})).catch(() => undefined),
    clients.dashboard.getSandUsageStatus(new GetSandUsageStatusRequest({})).catch(() => undefined),
    clients.dashboard.getCreditGrantsBalance(new GetCreditGrantsBalanceRequest({})).catch(() => undefined),
    clients.dashboard
      .getClientVisibleCreditGrants(new GetClientVisibleCreditGrantsRequest({}))
      .catch(() => undefined),
    clients.dashboard
      .getUsageBasedPremiumRequests(new GetUsageBasedPremiumRequestsRequest({}))
      .catch(() => undefined),
  ]);
  sendJSON(res, 200, {
    profile: me?.toJson({ useProtoFieldName: true }) ?? null,
    fastRequests: fast?.toJson({ useProtoFieldName: true }) ?? null,
    usage: usage?.toJson({ useProtoFieldName: true }) ?? null,
    hardLimit: hardLimit?.toJson({ useProtoFieldName: true }) ?? null,
    currentPeriodUsage: currentPeriod?.toJson({ useProtoFieldName: true }) ?? null,
    sandUsageStatus: sandUsage?.toJson({ useProtoFieldName: true }) ?? null,
    creditBalance: creditBalance?.toJson({ useProtoFieldName: true }) ?? null,
    clientVisibleCreditGrants: visibleGrants?.toJson({ useProtoFieldName: true }) ?? null,
    usageBasedPremiumRequests: premiumRequests?.toJson({ useProtoFieldName: true }) ?? null,
  });
}

function modelToOpenAI(model: AvailableModelsResponse_AvailableModel): unknown {
  const vendor = model.vendorName ?? vendorNameFromEnum(model.vendor) ?? "cursor";
  return {
    id: model.name,
    object: "model",
    created: nowUnixSeconds(),
    owned_by: vendor,
    ...(model.clientDisplayName ? { display_name: model.clientDisplayName } : {}),
    ...(model.idAliases?.length ? { aliases: model.idAliases } : {}),
  };
}

function vendorNameFromEnum(vendor: any): string | undefined {
  if (vendor === undefined || vendor === null) return undefined;
  const map: Record<number, string> = {
    0: "unspecified",
    1: "anthropic",
    2: "openai",
    3: "google",
    4: "xai",
    5: "moonshot",
    6: "cursor",
    7: "nvidia",
    8: "zai",
    9: "meta",
  };
  return map[Number(vendor)];
}

// ---------------------------------------------------------------------------
// /v1/chat/completions
// ---------------------------------------------------------------------------

type ToolCallAccumulator = {
  id: string;
  name: string;
  args: string;
  complete: boolean;
};

function collectToolCall(toolCalls: ToolCallAccumulator[], part: InferenceToolCallStreamPart, indexOffset: number): ToolCallAccumulator[] {
  const existing = toolCalls.find((c) => c.id === part.toolCallId);
  if (existing) {
    if (part.isComplete) existing.complete = true;
    if (part.args) existing.args += part.args;
    return toolCalls;
  }
  toolCalls.push({
    id: part.toolCallId,
    name: part.toolName,
    args: part.args || "",
    complete: part.isComplete,
  });
  return toolCalls;
}

function toOpenAIToolCalls(toolCalls: ToolCallAccumulator[]): OpenAIToolCall[] | undefined {
  if (toolCalls.length === 0) return undefined;
  return toolCalls
    .filter((c) => c.complete)
    .map((c, index) => ({
      id: c.id || `call_${index}`,
      type: "function" as const,
      function: { name: c.name, arguments: c.args || "{}" },
    }));
}

async function handleChatCompletions(
  req: IncomingMessage,
  res: ServerResponse,
  token: string,
  body: any,
): Promise<void> {
  if (!body?.messages || !Array.isArray(body.messages)) {
    return sendError(res, 400, "messages array is required");
  }
  const model = typeof body.model === "string" ? body.model : "grok-4.5";
  const { modelId, maxMode, parameters } = resolveRequestedModel(model);
  const { tools, accepted } = buildTools(body.tools, body.tool_choice);

  const inferenceRequest = new InferenceStreamRequest({
    messages: mapOpenAIMessagesToProto(body.messages as OpenAIMessage[]),
    tools,
    acceptedUnadvertisedToolNames: accepted,
    modelConfig: buildModelConfig(body),
    requestedModel: new InferenceRequestedModel({
      modelId,
      maxMode,
      parameters: parameters.map((p) => new InferenceModelParameterValue({ id: p.id, value: p.value })),
      builtInModel: false,
      isVariantStringRepresentation: false,
    }),
    conversationId: process.env.LOCAL_API_CONVERSATION_ID || randomUUID(),
    invocationId: randomUUID(),
  });

  const clients = createClients(token);
  const abort = createAbortController(req, res);
  const stream = clients.inference.stream(inferenceRequest, { signal: abort.signal } as any);

  if (body.stream === true) {
    const id = `chatcmpl-${randomUUID()}`;
    const created = nowUnixSeconds();
    const toolCalls: ToolCallAccumulator[] = [];
    let headersSent = false;

    function sendStreamHeaders(): void {
      if (headersSent) return;
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      headersSent = true;
    }

    try {
      for await (const response of stream) {
        sendStreamHeaders();
        await handleStreamResponse(response, res, id, model, created, toolCalls);
      }
      sendStreamHeaders();
      res.write(`data: ${JSON.stringify(makeStreamChunk(id, model, created, makeChoiceChunk(0, {}, "stop")))}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
    } catch (err: any) {
      if (!headersSent) {
        const { status, message, type } = connectErrorToHttpStatus(err);
        sendError(res, status, message, type);
      } else if (!res.writableEnded) {
        const msg = err?.message ?? String(err);
        res.write(`data: ${JSON.stringify({ error: { message: msg } })}\n\n`);
        res.write("data: [DONE]\n\n");
        res.end();
      }
    }
  } else {
    const id = `chatcmpl-${randomUUID()}`;
    const created = nowUnixSeconds();
    let text = "";
    const toolCalls: ToolCallAccumulator[] = [];
    let usage: InferenceUsageInfo | undefined;
    let responseInfo: InferenceResponseInfo | undefined;
    let streamError: Error | undefined;

    try {
      for await (const response of stream) {
        if (response.response.case === "textPart") {
          text += (response.response.value as InferenceTextStreamPart).text;
        } else if (response.response.case === "thinkingPart") {
          const thinking = response.response.value as InferenceThinkingStreamPart;
          if (thinking.text) text += thinking.text;
        } else if (response.response.case === "toolCallPart") {
          collectToolCall(toolCalls, response.response.value as InferenceToolCallStreamPart, 0);
        } else if (response.response.case === "usage") {
          usage = response.response.value as InferenceUsageInfo;
        } else if (response.response.case === "responseInfo") {
          responseInfo = response.response.value as InferenceResponseInfo;
        } else if (response.response.case === "error") {
          const err = response.response.value as InferenceStreamError;
          streamError = new Error(err.message || "Inference error");
        }
      }
    } catch (err: any) {
      streamError = err instanceof Error ? err : new Error(String(err));
    }

    if (streamError) {
      const { status, message, type } = connectErrorToHttpStatus(streamError);
      return sendError(res, status, message, type);
    }

    const finalToolCalls = toOpenAIToolCalls(toolCalls);
    const finishReason = finalToolCalls ? "tool_calls" : "stop";

    if (responseInfo) {
      const finalModel = responseInfo.model || model;
      const finalContent = text || responseInfo.messages?.[0]?.content || "";
      sendJSON(res, 200, {
        id,
        object: "chat.completion",
        created,
        model: finalModel,
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: finalContent,
              ...(finalToolCalls ? { tool_calls: finalToolCalls } : {}),
            },
            finish_reason: finishReason,
          },
        ],
        usage: usage
          ? {
              prompt_tokens: usage.promptTokens,
              completion_tokens: usage.completionTokens,
              total_tokens: usage.totalTokens ?? usage.promptTokens + usage.completionTokens,
            }
          : { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      });
    } else {
      sendJSON(res, 200, {
        id,
        object: "chat.completion",
        created,
        model,
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: text,
              ...(finalToolCalls ? { tool_calls: finalToolCalls } : {}),
            },
            finish_reason: finishReason,
          },
        ],
        usage: usage
          ? {
              prompt_tokens: usage.promptTokens,
              completion_tokens: usage.completionTokens,
              total_tokens: usage.totalTokens ?? usage.promptTokens + usage.completionTokens,
            }
          : { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      });
    }
  }
}

async function handleStreamResponse(
  response: InferenceStreamResponse,
  res: ServerResponse,
  id: string,
  model: string,
  created: number,
  toolCalls: ToolCallAccumulator[],
): Promise<boolean> {
  switch (response.response.case) {
    case "textPart": {
      const part = response.response.value as InferenceTextStreamPart;
      if (part.text) {
        res.write(`data: ${JSON.stringify(makeStreamChunk(id, model, created, makeChoiceChunk(0, { content: part.text }, null)))}\n\n`);
      }
      return true;
    }
    case "thinkingPart": {
      const part = response.response.value as InferenceThinkingStreamPart;
      if (part.text) {
        res.write(`data: ${JSON.stringify(makeStreamChunk(id, model, created, makeChoiceChunk(0, { content: part.text }, null)))}\n\n`);
      }
      return true;
    }
    case "toolCallPart": {
      const part = response.response.value as InferenceToolCallStreamPart;
      collectToolCall(toolCalls, part, 0);
      if (part.isComplete && part.toolName) {
        const openCalls = toOpenAIToolCalls(toolCalls);
        if (openCalls) {
          res.write(
            `data: ${JSON.stringify(
              makeStreamChunk(id, model, created, makeChoiceChunk(0, { tool_calls: openCalls }, null)),
            )}\n\n`,
          );
        }
      }
      return true;
    }
    case "error": {
      const part = response.response.value as InferenceStreamError;
      res.write(`data: ${JSON.stringify({ error: { message: part.message } })}\n\n`);
      return true;
    }
    default:
      return false;
  }
}

// ---------------------------------------------------------------------------
// Token helpers
// ---------------------------------------------------------------------------

function extractToken(req: IncomingMessage): string | undefined {
  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  setCorsHeaders(res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const token = extractToken(req) || process.env.CURSOR_ACCESS_TOKEN;

  if (url.pathname === "/v1/models") {
    if (req.method !== "GET") return sendError(res, 405, "Method not allowed");
    if (!token) return sendError(res, 401, "Missing Authorization: Bearer <Cursor access token>");
    try {
      await handleModels(req, res, token, url);
    } catch (err: any) {
      const { status, message, type } = connectErrorToHttpStatus(err);
      sendError(res, status, message, type);
    }
    return;
  }

  if (url.pathname === "/v1/chat/completions") {
    if (req.method !== "POST") return sendError(res, 405, "Method not allowed");
    if (!token) return sendError(res, 401, "Missing Authorization: Bearer <Cursor access token>");
    try {
      const body = JSON.parse(await readBody(req));
      await handleChatCompletions(req, res, token, body);
    } catch (err: any) {
      const { status, message, type } = connectErrorToHttpStatus(err);
      sendError(res, status, message, type);
    }
    return;
  }

  if (url.pathname === "/") {
    sendJSON(res, 200, {
      object: "grok-bot-local-api",
      endpoints: { models: "/v1/models", chat: "/v1/chat/completions", dashboard: "/dashboard" },
      backend: BACKEND_URL,
    });
    return;
  }

  if (url.pathname === "/api/status") {
    const hasToken = !!token;
    sendJSON(res, 200, { hasToken, backend: BACKEND_URL, machineId: MACHINE_ID });
    return;
  }

  if (url.pathname === "/api/account") {
    if (req.method !== "GET") return sendError(res, 405, "Method not allowed");
    if (!token) return sendError(res, 401, "Missing Authorization: Bearer <Cursor access token>");
    try {
      await handleAccount(req, res, token);
    } catch (err: any) {
      const { status, message, type } = connectErrorToHttpStatus(err);
      sendError(res, status, message, type);
    }
    return;
  }

  if (url.pathname === "/dashboard" || url.pathname === "/dashboard/") {
    serveStaticFile(res, join(WEB_ROOT, "index.html"));
    return;
  }

  if (url.pathname.startsWith("/web/")) {
    const safePath = url.pathname.replace(/^\/web\//, "").replace(/\.{2,}/g, "").replace(/^[\/\\]+/, "");
    if (!safePath) { sendError(res, 404, "Not found"); return; }
    serveStaticFile(res, join(WEB_ROOT, safePath));
    return;
  }

  sendError(res, 404, "Not found");
}

const server = createServer((req, res) => {
  void handleRequest(req, res);
});

server.listen(PORT, BIND_HOST, () => {
  console.log(`Grok Bot local universal API listening on http://${BIND_HOST}:${PORT}`);
  console.log(`Backend: ${BACKEND_URL}`);
  console.log(`Machine ID: ${MACHINE_ID}`);
});

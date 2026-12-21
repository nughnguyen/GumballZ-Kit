import { createElement, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { allTools, categories, toolUrl, toolsBySlug } from './catalog.js';
import { APP_NAME } from './brand.js';

const inputLimit = 200_000;
const outputLimit = 1_300;
const optionValue = option => String(typeof option === 'object' ? option.value : option);
const isLocalField = field => field.type === 'file' || field.type === 'password' || Boolean(field.secret || field.localOnly) || /(?:password|secret)$/i.test(field.name);
const reviewTools = new Set(['http-client', 'javascript-playground', 'screen-recorder', 'webcam-recorder', 'webcam-photo', 'voice-recorder']);
const privateResults = new Set(['password-generator', 'passphrase-generator', 'secret-generator', 'pin-generator', 'totp-generator', 'env-config-validator']);

export const webMcpName = slug => slug.replaceAll('-', '_');
export const textInput = (description, maxLength = inputLimit) => ({ type: 'string', description, maxLength });
export const choiceInput = (description, values) => ({ type: typeof values[0], description, enum: values });
export const numberInput = (description, minimum, maximum, integer = true) => ({
  type: integer ? 'integer' : 'number',
  description,
  ...(minimum != null ? { minimum } : {}),
  ...(maximum != null ? { maximum } : {}),
});

export function toolDefinition(tool, properties, { required = [], description = tool.description, review = false, readOnly = false } = {}) {
  return {
    name: webMcpName(tool.slug),
    title: tool.name,
    description,
    inputSchema: { type: 'object', additionalProperties: false, properties, ...(required.length ? { required } : {}) },
    annotations: { readOnlyHint: readOnly, untrustedContentHint: true, consequentialHint: review },
  };
}

function fieldDefinition(field) {
  if (field.type === 'select') return choiceInput(field.label, field.options.map(optionValue));
  if (field.type === 'number') return numberInput(field.label, field.min, field.max, Number.isInteger(field.step));
  if (field.type === 'checkbox') return { type: 'boolean', description: field.label };
  if (field.type === 'color') return { ...textInput(field.label, 7), pattern: '^#[0-9a-fA-F]{6}$' };
  return textInput(field.label);
}

export function engineRegistration(tool, fields) {
  const localFields = fields.filter(isLocalField);
  const usesFiles = localFields.some(field => field.type === 'file');
  const usesSecrets = localFields.some(field => field.type !== 'file');
  const alwaysReview = reviewTools.has(tool.slug) || usesSecrets;
  const properties = Object.fromEntries(fields.filter(field => !isLocalField(field)).map(field => [field.name, fieldDefinition(field)]));
  const required = fields.filter(field => !isLocalField(field) && field.required && field.default == null).map(field => field.name);
  const description = tool.description +
    (usesFiles ? ' Uses the files selected in this workspace. If files are needed, ask the user to select them here.' : '') +
    (usesSecrets ? ' The user enters any credentials in the workspace.' : '') +
    (alwaysReview ? ' The user reviews and runs this request in the page.' : ' Show the result in the current workspace.');
  return {
    alwaysReview,
    localFields,
    privateResult: alwaysReview || privateResults.has(tool.slug) || tool.category === 'security',
    definition: toolDefinition(tool, properties, { required, description, review: alwaysReview }),
  };
}

function accepts(value, schema) {
  if (schema.type === 'array') {
    return Array.isArray(value) && value.length >= (schema.minItems ?? 0) && value.length <= (schema.maxItems ?? Infinity) &&
      (!schema.uniqueItems || new Set(value).size === value.length) && value.every(item => accepts(item, schema.items));
  }
  if (schema.type === 'integer' ? !Number.isSafeInteger(value) : typeof value !== schema.type) return false;
  if (schema.enum && !schema.enum.includes(value)) return false;
  if (typeof value === 'string') {
    return value.length <= (schema.maxLength ?? inputLimit) && (!schema.pattern || new RegExp(schema.pattern).test(value));
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= (schema.minimum ?? -Infinity) && value <= (schema.maximum ?? Infinity);
  }
  return true;
}

export function validateArgs(args, schema) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Provide an object of tool arguments.');
  for (const key of schema.required ?? []) {
    if (!Object.hasOwn(args, key)) throw new Error('Missing input: ' + key + '.');
  }
  const input = Object.entries(args);
  for (const [key, value] of input) {
    if (!Object.hasOwn(schema.properties, key)) throw new Error('Unknown input: ' + key + '.');
    if (!accepts(value, schema.properties[key])) throw new Error('Invalid input: ' + key + '.');
  }
  return Object.fromEntries(input);
}

export function textResult(text) {
  return text.length > outputLimit ? { text: text.slice(0, outputLimit), truncated: true } : { text };
}

export function engineResult(result, privateResult) {
  if (privateResult) {
    const downloads = Array.isArray(result) ? result.filter(item => item.blob instanceof Blob).length : 0;
    return { status: 'ok', message: `Result displayed in ${APP_NAME}.`, downloads };
  }
  if (!Array.isArray(result)) {
    const text = typeof result === 'string' ? result : JSON.stringify(result) ?? '';
    return { status: 'ok', ...textResult(text) };
  }
  const outputs = result.filter(item => item.blob instanceof Blob);
  const text = result.map(item => item.text).filter(value => typeof value === 'string').join('\n');
  return {
    status: 'ok',
    ...(text ? textResult(text) : {}),
    downloads: outputs.length,
    ...(outputs.length ? { formats: [...new Set(outputs.map(item => item.blob.type).filter(Boolean))].slice(0, 5) } : {}),
    message: `Full result displayed in ${APP_NAME}.`,
  };
}

export function useWebMcpTool(definition, execute) {
  const handler = useRef(execute);
  useLayoutEffect(() => { handler.current = execute; }, [execute]);
  useEffect(() => {
    const context = document.modelContext ?? navigator.modelContext;
    if (!context?.registerTool) return;
    const controller = new AbortController();
    async function run(args, { signal } = {}) {
      const active = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
      if (active.aborted) return { status: 'cancelled' };
      try {
        const input = validateArgs(args, definition.inputSchema);
        const output = await handler.current(input, active);
        return output && typeof output === 'object' && output.status === 'error'
          ? { isError: true, ...output }
          : output;
      } catch (error) {
        if (active.aborted) return { status: 'cancelled' };
        return { status: 'error', isError: true, ...textResult(error?.message ?? 'Tool execution failed.') };
      }
    }
    void (async () => {
      try {
        await context.registerTool({ ...definition, execute: run }, { signal: controller.signal });
      } catch (error) {
        if (!controller.signal.aborted) console.warn(`${APP_NAME} WebMCP registration failed:`, definition.name, error);
      }
    })();
    return () => {
      controller.abort();
      try { context.unregisterTool?.(definition.name); } catch { /* AbortSignal already unregistered. */ }
    };
  }, [definition]);
}

export function useWorkspaceWebMcp(tool, properties, options, execute) {
  const definition = useRef(null);
  if (!definition.current) definition.current = toolDefinition(tool, properties, options);
  useWebMcpTool(definition.current, execute);
}

export function useWebMcpReview() {
  const request = useRef(null);
  const [pending, setPending] = useState(false);

  function take() {
    const current = request.current;
    if (!current) return null;
    request.current = null;
    current.signal.removeEventListener('abort', current.cancel);
    setPending(false);
    return current;
  }
  function finish(result) {
    take()?.resolve(result);
  }
  function begin(signal, prepare, onAbort) {
    if (signal.aborted) return { status: 'cancelled' };
    if (request.current) return { status: 'busy', message: 'A request is awaiting review in the workspace.' };
    prepare?.();
    return new Promise(resolve => {
      const cancel = () => { finish({ status: 'cancelled' }); onAbort?.(); };
      request.current = { resolve, cancel, signal };
      signal.addEventListener('abort', cancel, { once: true });
      setPending(true);
    });
  }
  useEffect(() => () => {
    const current = request.current;
    request.current = null;
    if (current) {
      current.signal.removeEventListener('abort', current.cancel);
      current.resolve({ status: 'cancelled' });
    }
  }, []);
  return { pending, begin, take, finish, isPending: () => Boolean(request.current) };
}

export function WebMcpReview({ children, onCancel }) {
  return createElement('section', { className: 'webmcp-review', 'aria-label': 'Browser agent request' },
    createElement('div', null, createElement('strong', null, 'Browser agent request'), children),
    createElement('button', { type: 'button', className: 'btn', onClick: onCancel }, 'Cancel request'));
}

const catalogSearch = toolDefinition({ slug: 'find-tools', name: 'Find tools' }, {
  query: textInput('Words in the tool name, category, or description.', 120),
  category: choiceInput('Optional category.', Object.keys(categories)),
  page: numberInput('Page number, starting at 1.', 1, allTools.length),
}, { description: `Find ${APP_NAME} tools. Use open_tool with a slug from the results to open a workspace and discover its callable tool.`, readOnly: true });

const catalogOpen = toolDefinition({ slug: 'open-tool', name: 'Open tool' }, {
  slug: textInput('Exact tool slug returned by find_tools.', 60),
}, { required: ['slug'], description: `Open a ${APP_NAME} tool workspace in this tab. The workspace registers its callable WebMCP tool when it is ready.` });

const raiseIssue = toolDefinition({ slug: 'raise-issue', name: 'Draft a GitHub issue' }, {
  kind: choiceInput('Issue type. Defaults to general.', ['general', 'bug', 'tool_request']),
  title: textInput('Short issue title or requested tool name.', 100),
  description: textInput('Public description. For bugs include reproduction steps and expected and actual behavior. Omit private data.', 1000),
  reference_url: textInput('Optional public HTTP or HTTPS reference without credentials.', 500),
}, {
  required: ['title', 'description'],
  description: `Draft a ${APP_NAME} GitHub issue only when requested. Returns needs_review immediately. The user must review the draft and submit it on GitHub.`,
  review: true,
});

function waitForWorkspace(name, signal) {
  const context = document.modelContext ?? navigator.modelContext;
  if (!context?.getTools || !context.addEventListener || signal.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    function finish(ready) {
      clearTimeout(timeout);
      context.removeEventListener('toolchange', check);
      signal.removeEventListener('abort', cancel);
      resolve(ready);
    }
    function cancel() { finish(false); }
    async function check() {
      try {
        if ((await context.getTools()).some(tool => tool.name === name)) finish(true);
      } catch {
        finish(false);
      }
    }
    const timeout = setTimeout(cancel, 8000);
    context.addEventListener('toolchange', check);
    signal.addEventListener('abort', cancel, { once: true });
    void check();
  });
}

export function useCatalogWebMcp(base, currentPath, navigate, stageIssue, draftOpen) {
  useWebMcpTool(raiseIssue, ({ kind = 'general', title, description, reference_url = '' }) => {
    const reference = reference_url.trim();
    if (!title.trim() || /[\r\n]/.test(title) || !description.trim())
      throw new Error('Provide a single-line title and a description.');
    if (reference) {
      const url = URL.parse(reference);
      if (!url || !/^https?:\/\//.test(reference) || /\s/.test(reference) || url.username || url.password)
        throw new Error('Provide a public http:// or https:// URL without credentials.');
    }
    if (!stageIssue({ kind, title: title.trim(), description: description.trim(), reference, agent: true }))
      return { status: 'busy', message: 'A dialog is already open. Ask the user to finish or close it first.' };
    return { status: 'needs_review', message: 'Draft ready. Nothing has been sent. Ask the user to review it, choose Continue to GitHub and submit the issue there.' };
  });
  useWebMcpTool(catalogSearch, ({ query = '', category, page = 1 }) => {
    const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const matches = allTools.filter(tool => {
      if (category && category !== tool.category) return false;
      const text = (tool.name + ' ' + tool.slug + ' ' + tool.category + ' ' + tool.description).toLowerCase();
      return words.every(word => text.includes(word));
    });
    matches.sort((a, b) => Number(b.name.toLowerCase() === query.toLowerCase().trim()) - Number(a.name.toLowerCase() === query.toLowerCase().trim()));
    const size = 6;
    const index = (page - 1) * size;
    return {
      total: matches.length,
      ...(index + size < matches.length ? { nextPage: page + 1 } : {}),
      tools: matches.slice(index, index + size).map(tool => ({ slug: tool.slug, title: tool.name, category: tool.category, tool: webMcpName(tool.slug) })),
    };
  });
  useWebMcpTool(catalogOpen, async ({ slug }, signal) => {
    if (!Object.hasOwn(toolsBySlug, slug)) throw new Error('Unknown tool. Use find_tools to get valid slugs.');
    const path = toolUrl(slug);
    if (draftOpen && path !== currentPath)
      return { status: 'busy', message: 'Ask the user to finish or close the issue draft before navigating.' };
    if (path !== currentPath) navigate(path);
    const name = webMcpName(slug);
    const ready = await waitForWorkspace(name, signal);
    return signal.aborted ? { status: 'cancelled' } : { status: 'ok', path: base + path, tool: name, ready };
  });
}

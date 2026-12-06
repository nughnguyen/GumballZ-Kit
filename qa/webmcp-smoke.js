import { allTools, toolUrl } from '../src/catalog.js';

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};
const rootTools = ['find_tools', 'open_tool'];
const decode = value => typeof value === 'string' ? JSON.parse(value) : value;

export async function runWebMcpSmoke() {
  const context = document.modelContext;
  assert(context?.getTools && context?.executeTool, 'Enable the WebMCP testing flag in Chrome before running this check.');
  const find = async name => (await context.getTools()).find(tool => tool.name === name);
  const call = async (name, args) => {
    const tool = await find(name);
    assert(tool, 'Missing WebMCP tool ' + name);
    return decode(await context.executeTool(tool, args));
  };
  const search = await call('find_tools', { query: 'JSON Formatter' });
  assert(search.tools[0].slug === 'json-formatter', 'Catalog search missed the exact match.');
  assert((await call('find_tools', {})).total === allTools.length, 'Incomplete tool catalog.');
  assert((await call('open_tool', { slug: '__proto__' })).status === 'error', 'Unknown slug accepted.');
  for (const [index, catalog] of allTools.entries()) {
    const response = await call('open_tool', { slug: catalog.slug });
    const name = catalog.slug.replaceAll('-', '_');
    assert(response.ready && response.tool === name && response.path.endsWith(toolUrl(catalog.slug)), 'Workspace did not register: ' + catalog.slug);
    const registered = await context.getTools();
    assert(registered.length === rootTools.length + 1 && registered.every(tool => rootTools.includes(tool.name) || tool.name === name), 'A tool stayed registered after navigating: ' + catalog.slug);
    const tool = await find(name);
    assert(tool.inputSchema.type === 'object' && tool.inputSchema.additionalProperties === false, 'Invalid input schema for ' + catalog.slug);
    if ((index + 1) % 100 === 0) console.info('Verified WebMCP registration for ' + (index + 1) + ' tool routes.');
  }
  await call('open_tool', { slug: 'json-formatter' });
  const result = await call('json_formatter', { json: '{"b":2,"a":1}', sort_keys: true });
  assert(result.status === 'ok' && result.text === '{\n  "a": 1,\n  "b": 2\n}', 'The JSON formatter returned incorrect output.');
  assert((await call('json_formatter', { json: 'invalid' })).status === 'error', 'The JSON formatter accepted malformed JSON.');
  await call('open_tool', { slug: 'password-generator' });
  const secret = await call('password_generator', { length: 20 });
  assert(secret.status === 'ok' && !Object.hasOwn(secret, 'text'), 'Generated password was returned to the agent.');
  await call('open_tool', { slug: 'http-client' });
  const client = await find('http_client');
  const controller = new AbortController();
  const request = context.executeTool(client, { url: 'https://example.test/', send: true }, { signal: controller.signal });
  try {
    await new Promise(resolve => setTimeout(resolve, 50));
    assert(document.querySelector('[aria-label="Browser agent request"]'), 'HTTP request did not wait for user review.');
    assert(!document.querySelector('#field-send')?.checked, 'HTTP sending was preapproved.');
  } finally {
    controller.abort();
    await request.catch(() => {});
  }
  return { registeredRoutes: allTools.length, verified: ['catalog', 'lifecycle', 'formatter', 'private output', 'HTTP review'] };
}

const GITHUB_OWNER_ID = '126686575';
const REDIRECT_URL = 'https://kyle0401.github.io/learning/algorithm-design/';
const RETURN_FRAGMENT_KEY = 'algorithm-design-highlight-return';
const TABLE = 'algorithm_design_highlights';
const COLUMNS = 'id,chapter,start_offset,end_offset,quote,prefix,suffix,created_at';
const PAGE_SIZE = 200;
const AUTH_QUERY_KEYS = ['code', 'error', 'error_code', 'error_description', 'sb_flow_id'];

function configuredUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.pathname !== '/' ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('高亮同步服务的项目地址无效。');
  }
  return url;
}

function fragmentTarget(fragment) {
  if (!fragment?.startsWith('#')) return null;
  try {
    const target = document.getElementById(decodeURIComponent(fragment.slice(1)));
    return /^ch-([1-9]|10)$/.test(target?.closest('.chapter')?.id || '') ? target : null;
  } catch {
    return null;
  }
}

function currentFragment() {
  const hash = window.location.hash;
  const target = fragmentTarget(hash);
  const locationLink = document.querySelector('.side a[aria-current="location"]');
  const chapter = fragmentTarget(locationLink?.hash)?.closest('.chapter');
  if (target && (!chapter || target.closest('.chapter') === chapter)) return hash;
  return chapter ? locationLink.hash : '';
}

function redirectUrl() {
  const { origin, protocol, hostname } = window.location;
  if (protocol === 'http:' && hostname === '127.0.0.1') {
    return new URL(new URL(REDIRECT_URL).pathname, origin).href;
  }
  return REDIRECT_URL;
}

function consumeCallback() {
  const url = new URL(window.location.href);
  const hashParams = new URLSearchParams(url.hash.slice(1));
  const failedInHash = hashParams.has('error') || hashParams.has('error_code');
  if (!failedInHash && !AUTH_QUERY_KEYS.some((key) => url.searchParams.has(key))) return null;

  const callback = {
    code: url.searchParams.get('code'),
    flowId: url.searchParams.get('sb_flow_id') || undefined,
    failed: failedInHash || url.searchParams.has('error') || url.searchParams.has('error_code'),
  };
  for (const key of AUTH_QUERY_KEYS) url.searchParams.delete(key);
  if (failedInHash) url.hash = '';

  let target = null;
  try {
    const fragment = sessionStorage.getItem(RETURN_FRAGMENT_KEY);
    sessionStorage.removeItem(RETURN_FRAGMENT_KEY);
    target = fragmentTarget(fragment);
    if (target) url.hash = fragment;
  } catch {
    // The OAuth exchange can still succeed without a saved reading position.
  }
  window.history.replaceState(window.history.state, '', url);
  if (target) {
    requestAnimationFrame(() => {
      for (let element = target; element; element = element.parentElement) {
        if (element.matches('details')) element.open = true;
      }
      target.scrollIntoView({ block: 'start' });
    });
  }
  return callback;
}

function ownerIdentity(user) {
  // Supabase Auth currently exposes the provider ID as "id" in its user response.
  return user?.identities?.some((identity) =>
    identity.provider === 'github' && String(identity.provider_id ?? identity.id) === GITHUB_OWNER_ID
  ) ? { id: user.id, login: 'Kyle0401' } : null;
}

function asUserError(message, cause) {
  return new Error(message, { cause });
}

export async function createHighlightStore({ url, publishableKey } = {}) {
  let project;
  try {
    project = configuredUrl(url);
  } catch (cause) {
    throw asUserError('高亮同步服务的项目地址无效。', cause);
  }
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey || '')) {
    throw new Error('高亮同步服务缺少有效的可公开项目密钥。');
  }

  const { createClient } = await import('../software-testing/highlight-supabase.js');
  const client = createClient(project.origin, publishableKey, {
    auth: {
      autoRefreshToken: true,
      detectSessionInUrl: false,
      flowType: 'pkce',
      persistSession: true,
      storageKey: 'algorithm-design-auth-' + project.host,
    },
  });

  let owner = null;
  let verifiedToken = null;
  let rejectedToken = null;
  let generation = 0;
  let subscriber = null;

  function publish(nextOwner, error, initial = false) {
    const changed = owner?.id !== nextOwner?.id;
    owner = nextOwner;
    if (initial || changed || error) subscriber?.(owner, error);
  }

  async function confirm(session, initial = false) {
    const revision = ++generation;
    if (!session) {
      verifiedToken = null;
      rejectedToken = null;
      publish(null, undefined, initial);
      return;
    }
    if (session.access_token === rejectedToken) return;
    if (owner && session.access_token === verifiedToken) return;
    if (owner && session.user?.id !== owner.id) publish(null);

    const { data, error } = await client.auth.getUser(session.access_token);
    if (revision !== generation) return;
    if (error) throw asUserError('暂时无法验证 GitHub 登录状态，请重新登录。', error);

    const verifiedOwner = ownerIdentity(data.user);
    if (!verifiedOwner) {
      const denied = new Error('私人高亮仅对 Kyle0401 开放。请使用该账号登录。');
      rejectedToken = session.access_token;
      verifiedToken = null;
      if (!initial) publish(null, denied);
      await client.auth.signOut({ scope: 'local' });
      if (initial) throw denied;
      return;
    }
    rejectedToken = null;
    verifiedToken = session.access_token;
    publish(verifiedOwner, undefined, initial);
  }

  function authorizedOwner() {
    if (!owner) throw new Error('请先用 GitHub 账号登录高亮同步。');
    return owner.id;
  }

  function verifyActive(requestOwner) {
    if (owner?.id !== requestOwner) throw new Error('登录状态已变化，请重新登录。');
  }

  async function start(onSession) {
    if (subscriber) throw new Error('高亮同步已经初始化。');
    subscriber = onSession;
    try {
      const callback = consumeCallback();
      let result;
      if (callback) {
        if (callback.failed || !callback.code) throw new Error('GitHub 登录未完成，请重新登录。');
        result = await client.auth.exchangeCodeForSession(callback.code, { flowId: callback.flowId });
        if (result.error) throw asUserError('GitHub 登录已失效，请重新登录。', result.error);
      } else {
        result = await client.auth.getSession();
        if (result.error) throw asUserError('暂时无法读取登录状态，请重新登录。', result.error);
      }
      await confirm(result.data.session, true);
    } catch (error) {
      publish(null, undefined, true);
      throw error;
    } finally {
      client.auth.onAuthStateChange((_event, session) => {
        // Authentication SDK calls should run after its auth event has returned.
        window.setTimeout(() => {
          const pending = confirm(session);
          const revision = generation;
          pending.catch((error) => {
            if (revision === generation) {
              verifiedToken = null;
              publish(null, error);
            }
          });
        }, 0);
      });
    }
  }

  async function signIn() {
    const { data, error } = await client.auth.signInWithOAuth({
      provider: 'github',
      options: { redirectTo: redirectUrl(), skipBrowserRedirect: true },
    });
    if (error || !data.url) throw asUserError('暂时无法打开 GitHub 登录，请重试。', error);
    try {
      sessionStorage.setItem(RETURN_FRAGMENT_KEY, currentFragment());
    } catch {
      // Login remains available if the browser cannot save the reading position.
    }
    window.location.assign(data.url);
  }

  async function signOut() {
    const { error } = await client.auth.signOut({ scope: 'local' });
    if (error) throw asUserError('暂时无法退出登录，请重试。', error);
    generation++;
    verifiedToken = null;
    rejectedToken = null;
    publish(null);
  }

  async function list() {
    const requestOwner = authorizedOwner();
    const highlights = [];
    let cursor = '';
    while (true) {
      let query = client.from(TABLE).select(COLUMNS)
        .eq('user_id', requestOwner).order('id', { ascending: true }).limit(PAGE_SIZE);
      if (cursor) query = query.gt('id', cursor);
      const { data, error } = await query;
      verifyActive(requestOwner);
      if (error) throw asUserError('暂时无法读取高亮，请重试。', error);
      highlights.push(...data);
      if (data.length < PAGE_SIZE) return highlights;
      cursor = data.at(-1).id;
    }
  }

  async function add({ id, chapter, start_offset, end_offset, quote, prefix, suffix }) {
    const requestOwner = authorizedOwner();
    const { error } = await client.from(TABLE).upsert(
      { id, chapter, start_offset, end_offset, quote, prefix, suffix },
      { onConflict: 'id', ignoreDuplicates: true, defaultToNull: false },
    );
    verifyActive(requestOwner);
    if (error) throw asUserError('暂时无法保存高亮，请重试。', error);
  }

  async function remove(id) {
    const requestOwner = authorizedOwner();
    const { error } = await client.from(TABLE).delete().eq('id', id).eq('user_id', requestOwner);
    verifyActive(requestOwner);
    if (error) throw asUserError('暂时无法删除高亮，请重试。', error);
  }

  return { start, signIn, signOut, list, add, remove };
}

import assert from 'node:assert/strict';

/** 登录，并记成已经看过新人引导，直接进主页 */
export async function signIn(request, origin, username, password) {
  const login = await request.post(new URL('/api/login', origin).href, {data: {username, password}});
  assert.equal(login.status(), 200);
  const seen = await request.patch(new URL('/api/me/companion', origin).href, {data: {companion: 'none', welcomed: true}});
  assert.equal(seen.status(), 200);
  return seen.json();
}

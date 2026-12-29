import { it, expect, vi } from "vitest";
import type { App } from "vue";

it("unmounts the previous administrator on a browser identity change",async()=>{
  const root=document.createElement('div') as HTMLElement & {__vue_app__?:App};
  root.id="app";document.body.appendChild(root);
  history.replaceState({},'','/workspaces');
  localStorage.setItem('apicc.admin.token','first');
  localStorage.setItem('apicc.admin.browser','first');
  const user={id:'1',username:'alice',displayName:'Previous account',role:'SUPERADMIN'};
  vi.stubGlobal("matchMedia",()=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}}));
  vi.stubGlobal("fetch",async(url:string)=>{
    const body=url.endsWith('/me')?user:url.endsWith('/web/session')?
      {sessionId:'first',csrfToken:'proof',expiresAt:'2035-01-01T00:00:00Z',user}:
      url.endsWith('/auth/config')?{allowRegistration:false}:[];
    return Response.json(body);
  });
  try{
    await import('../src/main.js');
    await vi.waitFor(()=>expect(root.textContent).toContain(user.displayName),{timeout:5000});
    const icon=document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    expect(icon?.href).toBeTruthy();
    expect(icon?.href).toBe(root.querySelector<HTMLImageElement>('[data-testid="layout-brand"] img')?.src);
    localStorage.setItem('apicc.admin.token','next');
    localStorage.setItem('apicc.admin.browser','next');
    window.dispatchEvent(new StorageEvent('storage',{key:null}));
    await vi.waitFor(()=>expect(root.querySelector('[data-testid="login-card"]')).toBeTruthy());
    expect(root.textContent).not.toContain(user.displayName);
    expect(localStorage.getItem('apicc.admin.browser')).toBe('next');
  }finally{root.__vue_app__?.unmount();root.remove();vi.unstubAllGlobals();localStorage.clear()}
});

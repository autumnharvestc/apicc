import { mount, flushPromises } from '@vue/test-utils';
import { afterEach, it, expect, vi } from 'vitest';
import App from '../src/App.vue';
import { documentFixture } from './fixtures.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function openLive() {
  history.replaceState(null, '', '/s/' + 'a'.repeat(22) + '#key=synthetic-secret');
  const read = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(documentFixture())))
    .mockResolvedValueOnce(new Response(JSON.stringify({reason:'revoked'}), {status:410}));
  vi.stubGlobal('fetch', read);
  return { wrapper:mount(App), read };
}

it('drops the live copy when hidden and checks the grant again when returning', async () => {
  const {wrapper,read}=openLive();
  const visibility=vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
  try {
    await flushPromises();
    expect(wrapper.find('h1').exists()).toBe(true);
    visibility.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(wrapper.find('h1').exists()).toBe(false);
    expect(read).toHaveBeenCalledTimes(1);
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(read).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).toContain('授权已撤销');
    expect(wrapper.find('h1').exists()).toBe(false);
  } finally {wrapper.unmount();}
});

it('never keeps the old body after the browser replaces the grant fragment', async () => {
  const {wrapper,read}=openLive();
  try {
    await flushPromises();
    expect(wrapper.find('h1').exists()).toBe(true);
    history.replaceState(null,'',location.pathname+'#key=another-test-grant');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await flushPromises();
    expect(wrapper.find('h1').exists()).toBe(false);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[1][0].headers.get('X-Apicc-Share-Key')).toBe('another-test-grant');
    expect(wrapper.text()).toContain('授权已撤销');
  } finally {wrapper.unmount();}
});

it('rechecks a reopened link even if the grant fragment is unchanged', async () => {
  const {wrapper,read}=openLive();
  try {
    await flushPromises();
    expect(wrapper.find('h1').exists()).toBe(true);
    window.dispatchEvent(new PopStateEvent('popstate',{state:null}));
    await flushPromises();
    expect(read).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).toContain('授权已撤销');
    expect(wrapper.find('h1').exists()).toBe(false);
  } finally {wrapper.unmount();}
});

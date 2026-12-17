// What the Conversation, Changes and Usage share of a session's life on screen: the key of the
// route, the stream held while in front, the workspace remembered past the list, and a push made
// once per time in front. Over a stand-in store, hub and router, so each rule is seen alone.
import { renderHook } from "@testing-library/react-native";

import { useLastWorkspace, usePushOnce, useSessionKey, useWatchSession } from "./sessionLifecycle";
import { releaseSession, unwatch, watch } from "./store";

const KEY = "m1/123-456";
const mockRoute = { params: { id: KEY } as Record<string, unknown>, focused: true, again: 0, router: { push: jest.fn() } };
jest.mock("expo-router", () => {
  const { useEffect } = jest.requireActual<typeof import("react")>("react");
  return {
    useLocalSearchParams: () => mockRoute.params,
    useRouter: () => mockRoute.router,
    // As the real one: set up while focused, cleaned up on blur, and again when the callback changes
    // (`again` stands for the screen coming back in front).
    useFocusEffect: (callback: () => void | (() => void)) => {
      const again = mockRoute.again;
      useEffect(() => (mockRoute.focused && again >= 0 ? callback() : undefined), [callback, again]);
    },
  };
});

const mockLinks = { client: jest.fn() };
const mockClient = { name: "client" };
jest.mock("./fleet", () => ({
  useLinks: () => mockLinks,
  useClient: (mac: string | null) => (mac === null ? null : mockClient),
}));

const mockStore = {
  state: { bySession: new Map<string, { ended?: boolean }>(), sessions: [] as { id: string }[] },
  head: { workspace: undefined as string | undefined },
};
jest.mock("./store", () => ({
  octetStore: { getState: () => mockStore.state },
  watch: jest.fn(),
  unwatch: jest.fn(),
  releaseSession: jest.fn(),
  useSessionHead: () => mockStore.head,
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockRoute.params = { id: KEY };
  mockRoute.focused = true;
  mockLinks.client.mockReturnValue(mockClient);
  mockStore.state = { bySession: new Map(), sessions: [{ id: KEY }] };
  mockStore.head = { workspace: undefined };
});

describe("useSessionKey", () => {
  it("is the route's id and its Mac", async () => {
    expect((await renderHook(() => useSessionKey())).result.current).toEqual({ id: KEY, macId: "m1" });
  });

  it("is an empty id, and no Mac, for a route that has none or has a list", async () => {
    mockRoute.params = {};
    expect((await renderHook(() => useSessionKey())).result.current).toEqual({ id: "", macId: null });
    mockRoute.params = { id: [KEY, KEY] };
    expect((await renderHook(() => useSessionKey())).result.current).toEqual({ id: "", macId: null });
  });
});

describe("useWatchSession", () => {
  it("holds the stream while in front, and lets go on leaving, releasing nothing unless asked", async () => {
    const { unmount } = await renderHook(() => useWatchSession(KEY));
    expect(watch).toHaveBeenCalledTimes(1);
    expect(watch).toHaveBeenCalledWith(expect.anything(), mockLinks, KEY);
    await unmount();
    expect(unwatch).toHaveBeenCalledWith(mockLinks, KEY);
    expect(releaseSession).not.toHaveBeenCalled();
  });

  it("does nothing for a client that is not the Mac's link now, or an id that names no Mac", async () => {
    mockLinks.client.mockReturnValue({ name: "newer" });
    await (await renderHook(() => useWatchSession(KEY))).unmount();
    await (await renderHook(() => useWatchSession(""))).unmount();
    expect(watch).not.toHaveBeenCalled();
    expect(unwatch).not.toHaveBeenCalled();
  });

  it("lets go only of its own client's hold: a Mac paired again meanwhile keeps the new one", async () => {
    const { unmount } = await renderHook(() => useWatchSession(KEY));
    mockLinks.client.mockReturnValue({ name: "newer" });
    await unmount();
    expect(unwatch).not.toHaveBeenCalled();
  });

  it("releases on leaving when `releaseOnLeave` says so, and not when it says no", async () => {
    const yes = await renderHook(() => useWatchSession(KEY, { releaseOnLeave: () => true }));
    await yes.unmount();
    expect(releaseSession).toHaveBeenCalledWith(expect.anything(), mockLinks, KEY);
    jest.mocked(releaseSession).mockClear();
    const no = await renderHook(() => useWatchSession(KEY, { releaseOnLeave: () => false }));
    await no.unmount();
    expect(releaseSession).not.toHaveBeenCalled();
  });

  it("asks `releaseOnLeave` as it leaves, and does not hold the stream again for a new function each draw", async () => {
    let pushed = false;
    const { rerender, unmount } = await renderHook(() => useWatchSession(KEY, { releaseOnLeave: () => !pushed }));
    await rerender({});
    await rerender({});
    expect(watch).toHaveBeenCalledTimes(1);
    expect(unwatch).not.toHaveBeenCalled();
    pushed = true;
    await unmount();
    expect(releaseSession).not.toHaveBeenCalled();
  });

  it("without `listedOnly`, watches a session that is not listed, and never one that ended, though leaving still lets go", async () => {
    mockStore.state = { bySession: new Map(), sessions: [] };
    await (await renderHook(() => useWatchSession(KEY))).unmount();
    expect(watch).toHaveBeenCalledTimes(1);
    jest.mocked(watch).mockClear();
    jest.mocked(unwatch).mockClear();
    mockStore.state = { bySession: new Map([[KEY, { ended: true }]]), sessions: [{ id: KEY }] };
    await (await renderHook(() => useWatchSession(KEY, { releaseOnLeave: () => true }))).unmount();
    expect(watch).not.toHaveBeenCalled();
    expect(unwatch).toHaveBeenCalledWith(mockLinks, KEY);
    expect(releaseSession).toHaveBeenCalledTimes(1);
  });

  it("with `listedOnly`, skips a session that ended or is not listed, holding and letting go of nothing", async () => {
    mockStore.state = { bySession: new Map([[KEY, { ended: true }]]), sessions: [{ id: KEY }] };
    await (await renderHook(() => useWatchSession(KEY, { listedOnly: true }))).unmount();
    mockStore.state = { bySession: new Map(), sessions: [{ id: "m1/other" }] };
    await (await renderHook(() => useWatchSession(KEY, { listedOnly: true }))).unmount();
    expect(watch).not.toHaveBeenCalled();
    expect(unwatch).not.toHaveBeenCalled();
    expect(releaseSession).not.toHaveBeenCalled();
  });

  it("with `listedOnly`, watches a listed live session, and never releases it", async () => {
    await (await renderHook(() => useWatchSession(KEY, { listedOnly: true }))).unmount();
    expect(watch).toHaveBeenCalledTimes(1);
    expect(unwatch).toHaveBeenCalledTimes(1);
    expect(releaseSession).not.toHaveBeenCalled();
  });

  it("holds nothing while not in front", async () => {
    mockRoute.focused = false;
    await (await renderHook(() => useWatchSession(KEY))).unmount();
    expect(watch).not.toHaveBeenCalled();
  });
});

describe("useLastWorkspace", () => {
  it("keeps the workspace the list last gave, after the row is gone", async () => {
    mockStore.head = { workspace: "/w/one" };
    const { result, rerender } = await renderHook(() => useLastWorkspace(KEY));
    expect(result.current).toBe("/w/one");
    mockStore.head = { workspace: undefined };
    await rerender({});
    expect(result.current).toBe("/w/one");
    mockStore.head = { workspace: "/w/two" };
    await rerender({});
    expect(result.current).toBe("/w/two");
  });

  it("falls back on the route's, when the row never came; an empty one says nothing", async () => {
    expect((await renderHook(() => useLastWorkspace(KEY, "/w/routed"))).result.current).toBe("/w/routed");
    expect((await renderHook(() => useLastWorkspace(KEY, ""))).result.current).toBeUndefined();
    expect((await renderHook(() => useLastWorkspace(KEY))).result.current).toBeUndefined();
    mockStore.head = { workspace: "/w/listed" };
    expect((await renderHook(() => useLastWorkspace(KEY, "/w/routed"))).result.current).toBe("/w/listed");
  });
});

describe("usePushOnce", () => {
  const href = { pathname: "/usage", params: { id: KEY } } as const;

  it("pushes once however fast it is asked, and says whether it did", async () => {
    const { result } = await renderHook(() => usePushOnce());
    expect(result.current.push(href)).toBe(true);
    expect(result.current.push(href)).toBe(false);
    expect(mockRoute.router.push).toHaveBeenCalledTimes(1);
    expect(mockRoute.router.push).toHaveBeenCalledWith(href);
  });

  it("pushes again once the screen is in front again", async () => {
    const { result, rerender } = await renderHook(() => usePushOnce());
    expect(result.current.push(href)).toBe(true);
    mockRoute.again += 1;
    await rerender({});
    expect(result.current.push(href)).toBe(true);
    expect(mockRoute.router.push).toHaveBeenCalledTimes(2);
  });

  it("says whether it has pushed since the screen was in front", async () => {
    const { result, rerender } = await renderHook(() => usePushOnce());
    expect(result.current.pushed()).toBe(false);
    result.current.push(href);
    expect(result.current.pushed()).toBe(true);
    mockRoute.again += 1;
    await rerender({});
    expect(result.current.pushed()).toBe(false);
  });

  it("is the same function while the router is", async () => {
    const { result, rerender } = await renderHook(() => usePushOnce());
    const first = result.current.push;
    await rerender({});
    expect(result.current.push).toBe(first);
  });
});

package queue

import (
	"context"
	"sync"
	"testing"
	"time"

	"xdcc_server/internal/entities"
	"xdcc_server/internal/store"
)

type fakeDiscoverer struct {
	mu         sync.Mutex
	discoverFn func(ctx context.Context, server, bot string) (string, error)
	started    map[string]string // bot → channel given to DownloadPack
	discovered []string
	startedCh  chan string
	discCh     chan string
}

func newFakeDiscoverer() *fakeDiscoverer {
	return &fakeDiscoverer{
		started:   make(map[string]string),
		startedCh: make(chan string, 16),
		discCh:    make(chan string, 16),
	}
}

func (f *fakeDiscoverer) DiscoverChannel(ctx context.Context, server, bot string) (string, error) {
	f.mu.Lock()
	fn := f.discoverFn
	f.discovered = append(f.discovered, bot)
	f.mu.Unlock()
	f.discCh <- bot
	if fn != nil {
		return fn(ctx, server, bot)
	}
	return "", nil
}

func (f *fakeDiscoverer) DownloadPack(ctx context.Context, pack *entities.XDCCPack, channel string, _ func(int64, int64, float64)) (string, error) {
	f.mu.Lock()
	f.started[pack.Bot] = channel
	f.mu.Unlock()
	f.startedCh <- pack.Bot + "|" + channel
	<-ctx.Done()
	return "", ctx.Err()
}

func (f *fakeDiscoverer) startedFor(bot string) (string, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	ch, ok := f.started[bot]
	return ch, ok
}

func (f *fakeDiscoverer) discoveredCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.discovered)
}

func waitFor(t *testing.T, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("condition not met within timeout")
}

func TestDiscovery_SameChannelOneDownload(t *testing.T) {
	qm, ms := newTestQM(t)
	f := newFakeDiscoverer()
	gate := make(chan struct{})
	f.discoverFn = func(ctx context.Context, server, bot string) (string, error) {
		<-gate
		return "#same", nil
	}
	qm.SetIRCManager(f)

	id1, err := ms.EnqueueDownload(context.Background(), store.DownloadRecord{
		Bot: "BotA", ServerAddress: "irc.t.net", PackMessage: "xdcc send #1", Priority: 100,
	})
	if err != nil {
		t.Fatal(err)
	}
	id2, _ := ms.EnqueueDownload(context.Background(), store.DownloadRecord{
		Bot: "BotB", ServerAddress: "irc.t.net", PackMessage: "xdcc send #2", Priority: 100,
	})
	qm.tryDispatch()

	// Both discoveries start in parallel before any result is available.
	waitFor(t, func() bool { return f.discoveredCount() == 2 })
	close(gate)

	// Exactly one download starts; the other waits for the same channel slot.
	waitFor(t, func() bool {
		_, okA := f.startedFor("BotA")
		_, okB := f.startedFor("BotB")
		return okA || okB
	})
	time.Sleep(50 * time.Millisecond)
	ch1, ok1 := f.startedFor("BotA")
	_, ok2 := f.startedFor("BotB")
	if ok1 && ok2 {
		t.Fatal("both downloads started on the same channel")
	}
	if ok1 && ch1 != "#same" {
		t.Fatalf("expected channel #same, got %q", ch1)
	}

	// Both records must have the discovered channel persisted.
	waitFor(t, func() bool {
		d1, _ := ms.GetDownload(context.Background(), id1)
		d2, _ := ms.GetDownload(context.Background(), id2)
		return d1 != nil && d2 != nil && d1.Channel == "#same" && d2.Channel == "#same"
	})
}

func TestDiscovery_DifferentChannelsParallel(t *testing.T) {
	qm, ms := newTestQM(t)
	f := newFakeDiscoverer()
	f.discoverFn = func(ctx context.Context, server, bot string) (string, error) {
		if bot == "BotA" {
			return "#chana", nil
		}
		return "#chanb", nil
	}
	qm.SetIRCManager(f)

	_, _ = ms.EnqueueDownload(context.Background(), store.DownloadRecord{
		Bot: "BotA", ServerAddress: "irc.t.net", PackMessage: "xdcc send #1", Priority: 100,
	})
	_, _ = ms.EnqueueDownload(context.Background(), store.DownloadRecord{
		Bot: "BotB", ServerAddress: "irc.t.net", PackMessage: "xdcc send #2", Priority: 100,
	})
	qm.tryDispatch()

	waitFor(t, func() bool {
		_, okA := f.startedFor("BotA")
		_, okB := f.startedFor("BotB")
		return okA && okB
	})
	if ch, _ := f.startedFor("BotA"); ch != "#chana" {
		t.Errorf("BotA started on %q, want #chana", ch)
	}
	if ch, _ := f.startedFor("BotB"); ch != "#chanb" {
		t.Errorf("BotB started on %q, want #chanb", ch)
	}
}

func TestDiscovery_UsesCache(t *testing.T) {
	qm, ms := newTestQM(t)
	f := newFakeDiscoverer()
	qm.SetIRCManager(f)
	if err := ms.SetBotChannel(context.Background(), "irc.t.net", "BotA", "#cached"); err != nil {
		t.Fatal(err)
	}

	_, _ = ms.EnqueueDownload(context.Background(), store.DownloadRecord{
		Bot: "BotA", ServerAddress: "irc.t.net", PackMessage: "xdcc send #1", Priority: 100,
	})
	qm.tryDispatch()

	waitFor(t, func() bool {
		ch, ok := f.startedFor("BotA")
		return ok && ch == "#cached"
	})
	if n := f.discoveredCount(); n != 0 {
		t.Errorf("expected cache hit without WHOIS, got %d discoveries", n)
	}
}

func TestDiscovery_FallbackChannel(t *testing.T) {
	qm, ms := newTestQM(t)
	f := newFakeDiscoverer()
	f.discoverFn = func(ctx context.Context, server, bot string) (string, error) {
		return "", nil
	}
	qm.SetIRCManager(f)

	id, _ := ms.EnqueueDownload(context.Background(), store.DownloadRecord{
		Bot: "BotA", ServerAddress: "irc.t.net", PackMessage: "xdcc send #1", Priority: 100,
		FallbackChannel: "#fallback",
	})
	qm.tryDispatch()

	waitFor(t, func() bool {
		ch, ok := f.startedFor("BotA")
		return ok && ch == "#fallback"
	})
	d, _ := ms.GetDownload(context.Background(), id)
	if d == nil || d.Channel != "#fallback" {
		t.Fatalf("expected fallback persisted, got %+v", d)
	}
}

func TestDiscovery_NoChannelUsesNochanKey(t *testing.T) {
	qm, ms := newTestQM(t)
	f := newFakeDiscoverer()
	f.discoverFn = func(ctx context.Context, server, bot string) (string, error) {
		return "", nil
	}
	qm.SetIRCManager(f)

	id1, _ := ms.EnqueueDownload(context.Background(), store.DownloadRecord{
		Bot: "BotA", ServerAddress: "irc.t.net", PackMessage: "xdcc send #1", Priority: 100,
	})
	id2, _ := ms.EnqueueDownload(context.Background(), store.DownloadRecord{
		Bot: "BotB", ServerAddress: "irc.t.net", PackMessage: "xdcc send #2", Priority: 100,
	})
	qm.tryDispatch()

	waitFor(t, func() bool {
		_, okA := f.startedFor("BotA")
		_, okB := f.startedFor("BotB")
		return okA && okB
	})
	// Different bots without a channel run in parallel, keyed by bot.
	qm.mu.RLock()
	slotA, okA := qm.channelSlots[slotKey("irc.t.net", "", "BotA")]
	slotB, okB := qm.channelSlots[slotKey("irc.t.net", "", "BotB")]
	qm.mu.RUnlock()
	if !okA || slotA != id1 || !okB || slotB != id2 {
		t.Fatalf("expected nochan slots for both bots, got A=%v(%v) B=%v(%v)", slotA, okA, slotB, okB)
	}
}

func TestDiscovery_CancelledOnRemove(t *testing.T) {
	qm, ms := newTestQM(t)
	f := newFakeDiscoverer()
	started := make(chan struct{})
	release := make(chan struct{})
	f.discoverFn = func(ctx context.Context, server, bot string) (string, error) {
		close(started)
		select {
		case <-ctx.Done():
			return "", ctx.Err()
		case <-release:
			return "#late", nil
		}
	}
	qm.SetIRCManager(f)

	id, _ := ms.EnqueueDownload(context.Background(), store.DownloadRecord{
		Bot: "BotA", ServerAddress: "irc.t.net", PackMessage: "xdcc send #1", Priority: 100,
	})
	qm.tryDispatch()
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("discovery did not start")
	}

	if err := qm.RemoveDownload(id); err != nil {
		t.Fatal(err)
	}
	close(release)
	waitFor(t, func() bool {
		qm.mu.RLock()
		defer qm.mu.RUnlock()
		_, inDisc := qm.discovering[id]
		return !inDisc
	})
	if _, ok := f.startedFor("BotA"); ok {
		t.Fatal("download started despite removal during discovery")
	}
}

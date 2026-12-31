package ircmanager

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"

	xdccirc "xdcc_server/internal/irc"

	"github.com/lrstanley/girc"
)

const (
	whoisTimeout      = 30 * time.Second
	maxWhoisPerServer = 3
	whoisDefaultPort  = 6667
)

// DiscoverChannel sends a WHOIS for bot on the persistent connection to
// serverAddr and returns the first non-blacklisted channel the bot is in,
// normalized (lowercase, '#' prefix). It returns "" when the bot has no
// usable channel. It does not JOIN or send any XDCC request.
func (m *Manager) DiscoverChannel(ctx context.Context, serverAddr, bot string) (string, error) {
	if bot == "" {
		return "", fmt.Errorf("bot is required")
	}

	_, conn, err := m.ensureConnection(serverAddr, whoisDefaultPort)
	if err != nil {
		return "", fmt.Errorf("ensuring connection to %s: %w", serverAddr, err)
	}

	conn.mu.RLock()
	ircClient := conn.irc
	conn.mu.RUnlock()
	if ircClient == nil {
		return "", fmt.Errorf("persistent connection to %s has no IRC client", serverAddr)
	}

	// Limit concurrent WHOIS queries per server.
	sem := m.whoisSemaphore(serverAddr)
	select {
	case sem <- struct{}{}:
		defer func() { <-sem }()
	case <-ctx.Done():
		return "", ctx.Err()
	}

	resultCh := make(chan string, 1)
	var mu sync.Mutex
	var channels []string

	cuids := []string{ircClient.Handlers.Add(girc.RPL_WHOISCHANNELS, func(_ *girc.Client, e girc.Event) {
		if len(e.Params) < 2 || !strings.EqualFold(e.Params[1], bot) {
			return
		}
		raw := e.Params[len(e.Params)-1]
		mu.Lock()
		defer mu.Unlock()
		for _, part := range strings.Fields(raw) {
			part = strings.TrimLeft(part, "@+%&~")
			if !strings.HasPrefix(part, "#") {
				continue
			}
			channels = append(channels, xdccirc.NormalizeChannel(part))
		}
	}), ircClient.Handlers.Add(girc.RPL_ENDOFWHOIS, func(_ *girc.Client, e girc.Event) {
		if len(e.Params) < 2 || !strings.EqualFold(e.Params[1], bot) {
			return
		}
		mu.Lock()
		found := append([]string(nil), channels...)
		mu.Unlock()
		ch := ""
		for _, c := range found {
			if m.cfg.IsChannelBlacklisted(c) {
				continue
			}
			ch = c
			break
		}
		select {
		case resultCh <- ch:
		default:
		}
	})}
	defer func() {
		for _, cuid := range cuids {
			ircClient.Handlers.Remove(cuid)
		}
	}()

	ircClient.Cmd.Whois(bot)

	timer := time.NewTimer(whoisTimeout)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return "", ctx.Err()
	case <-timer.C:
		return "", fmt.Errorf("WHOIS timeout for bot %s on %s", bot, serverAddr)
	case ch := <-resultCh:
		return ch, nil
	}
}

// whoisSemaphore returns the per-server WHOIS concurrency semaphore.
func (m *Manager) whoisSemaphore(serverAddr string) chan struct{} {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.whoisSem == nil {
		m.whoisSem = make(map[string]chan struct{})
	}
	sem, ok := m.whoisSem[serverAddr]
	if !ok {
		sem = make(chan struct{}, maxWhoisPerServer)
		m.whoisSem[serverAddr] = sem
	}
	return sem
}

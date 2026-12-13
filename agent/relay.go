package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Supa calls VinVerdict's two agent functions on Supabase directly (supabase/migrations/20261214_agent.sql) with the
// public key: the heartbeat every 20 seconds never goes through Vercel.
type Supa struct {
	URL  string `json:"url"`
	Key  string `json:"key"`
	http *http.Client
}

func newHTTP() *http.Client { return &http.Client{Timeout: 20 * time.Second} }

// supaConfig asks VinVerdict once where its Supabase is (op agent_config; both values are public) and keeps the
// answer in agent.json, so a restart works offline until the network is back.
func supaConfig(ctx context.Context, home string, c Collector) (Supa, error) {
	cache := filepath.Join(home, "agent.json")
	var s Supa
	if b, err := os.ReadFile(cache); err == nil && json.Unmarshal(b, &s) == nil && validSupa(s) {
		s.http = newHTTP()
		return s, nil
	}
	body, _ := json.Marshal(map[string]string{"key": c.Key, "op": "agent_config"})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(c.Base, "/")+"/api/collector", bytes.NewReader(body))
	if err != nil {
		return s, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "VinVerdict-agent/"+version)
	res, err := newHTTP().Do(req)
	if err != nil {
		return s, err
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(res.Body, 64<<10))
	if res.StatusCode != http.StatusOK {
		return s, fmt.Errorf("VinVerdict said %d: %s", res.StatusCode, strings.TrimSpace(string(b)))
	}
	if err := json.Unmarshal(b, &s); err != nil || !validSupa(s) {
		return s, errors.New("VinVerdict's answer had no Supabase address")
	}
	if out, err := json.Marshal(s); err == nil {
		_ = os.WriteFile(cache, out, 0o600)
	}
	s.http = newHTTP()
	return s, nil
}

// validSupa accepts only an https *.supabase.co address: a tampered cache can't point the agent elsewhere.
func validSupa(s Supa) bool {
	u, err := url.Parse(s.URL)
	return err == nil && u.Scheme == "https" && strings.HasSuffix(u.Hostname(), ".supabase.co") && u.Port() == "" && u.User == nil && s.Key != "" && len(s.Key) < 400
}

func (s Supa) rpc(ctx context.Context, fn string, args any, out any) error {
	body, err := json.Marshal(args)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(s.URL, "/")+"/rest/v1/rpc/"+fn, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("apikey", s.Key)
	// The old kind of public key is a JWT and also goes as the bearer; a new publishable key goes only as apikey.
	if strings.HasPrefix(s.Key, "eyJ") {
		req.Header.Set("Authorization", "Bearer "+s.Key)
	}
	req.Header.Set("User-Agent", "VinVerdict-agent/"+version)
	res, err := s.http.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(res.Body, 256<<10))
	if res.StatusCode/100 != 2 {
		return fmt.Errorf("%s: %d %s", fn, res.StatusCode, strings.TrimSpace(string(b))[:min(len(strings.TrimSpace(string(b))), 200)])
	}
	if out == nil || len(b) == 0 {
		return nil
	}
	return json.Unmarshal(b, out)
}

// Command is one thing the owner asked the PC to do from his phone.
type Command struct {
	ID   int64   `json:"id"`
	Kind string  `json:"kind"`
	Arg  *string `json:"arg"`
	// Body: a shared screenshot's text ("read"; supabase/migrations/20261215_share.sql).
	Body *string `json:"body"`
}

func (s Supa) beat(ctx context.Context, hash string, status Status) ([]Command, error) {
	var cmds []Command
	err := s.rpc(ctx, "agent_beat", map[string]any{"p_key_hash": hash, "p_status": status}, &cmds)
	return cmds, err
}

func (s Supa) done(ctx context.Context, hash string, id int64, ok bool, result string) error {
	if len(result) > 300 {
		result = result[:300]
	}
	return s.rpc(ctx, "agent_done", map[string]any{"p_key_hash": hash, "p_id": id, "p_ok": ok, "p_result": result}, nil)
}

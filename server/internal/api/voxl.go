package api

import (
	"context"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"time"
)

const voxlCSP = "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; worker-src 'self' blob:; connect-src 'self' ws: wss:; frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'"

func (s *Server) computerVoxlRedirect(w http.ResponseWriter, r *http.Request) {
	target := r.URL.Path + "/"
	if r.URL.RawQuery != "" {
		target += "?" + r.URL.RawQuery
	}
	http.Redirect(w, r, target, http.StatusTemporaryRedirect)
}

// computerVoxl reverse-proxies HTTP and WebSocket traffic to voxl inside the
// bot's computer over an exec pipe (no open container ports).
func (s *Server) computerVoxl(w http.ResponseWriter, r *http.Request) {
	_, o, ok := s.computerOf(w, r)
	if !ok {
		return
	}
	// File uploads, drops and recordings are only allowed while the person
	// holds control of the computer.
	if r.Method != http.MethodGet && r.Method != http.MethodHead && !s.Computer.UserHasControl(o) {
		writeErr(w, http.StatusConflict, "take control first")
		return
	}

	// Override the top-level frame-ancestors 'none' so gbot's own UI can
	// embed voxl in a same-origin iframe.
	w.Header().Set("X-Frame-Options", "SAMEORIGIN")
	w.Header().Set("Content-Security-Policy", voxlCSP)

	subPath := "/" + strings.TrimPrefix(r.PathValue("path"), "/")
	target := &url.URL{Scheme: "http", Host: "127.0.0.1:6901"}

	proxy := &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(target)
			pr.Out.URL.Path = subPath
			pr.Out.URL.RawPath = ""
			pr.Out.Host = "127.0.0.1:6901"
			// Never forward gbot session cookies into the sandbox.
			pr.Out.Header.Del("Cookie")
		},
		Transport: &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				return s.Computer.DialVoxl(ctx, o)
			},
			// Close each short-lived exec bridge once an HTTP request finishes;
			// WebSocket upgrades hijack the connection and stay open.
			DisableKeepAlives:     true,
			ResponseHeaderTimeout: 10 * time.Second,
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
			writeErr(w, http.StatusBadGateway, "voxl is not available in this computer")
		},
	}
	proxy.ServeHTTP(w, r)
}

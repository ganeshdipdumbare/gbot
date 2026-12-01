package computer

import (
	"bufio"
	"context"
	"net/http"
	"testing"
)

func TestDialVoxlHTTPBridge(t *testing.T) {
	m, o := streamManager(`read line; printf 'HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok'`)
	conn, err := m.DialVoxl(context.Background(), o)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()

	if _, err := conn.Write([]byte("GET /healthz HTTP/1.1\r\nHost: 127.0.0.1:6901\r\n\r\n")); err != nil {
		t.Fatal(err)
	}
	resp, err := http.ReadResponse(bufio.NewReader(conn), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d, want 200", resp.StatusCode)
	}
}

func TestUserHasControl(t *testing.T) {
	m, o := streamManager(`true`)
	if m.UserHasControl(o) {
		t.Fatal("expected bot control initially")
	}
	m.boxes[o.Key()].controller = "user"
	if !m.UserHasControl(o) {
		t.Fatal("expected user control")
	}
	m.boxes[o.Key()].asleep = true
	if m.UserHasControl(o) {
		t.Fatal("asleep box should not report user control")
	}
}

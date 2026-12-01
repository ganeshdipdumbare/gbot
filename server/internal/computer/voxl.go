package computer

import (
	"context"
	"io"
	"net"
	"os/exec"
	"sync"
	"syscall"
	"time"
)

// UserHasControl reports whether the person currently holds control of the
// computer (rather than the bot).
func (m *Manager) UserHasControl(o Owner) bool {
	k := o.Key()
	m.mu.Lock()
	defer m.mu.Unlock()
	b := m.boxes[k]
	return b != nil && !b.starting && !b.asleep && b.controller == "user"
}

// DialVoxl opens a stream to voxl's loopback server (127.0.0.1:6901) inside
// the computer over an exec pipe, so the sandbox never opens a port and
// works identically with --network none.
func (m *Manager) DialVoxl(_ context.Context, o Owner) (net.Conn, error) {
	id, err := m.container(o, false)
	if err != nil {
		return nil, err
	}
	bin, args := m.d.pipe(id, "gbot", nil, "socat", "STDIO", "TCP:127.0.0.1:6901")
	cmd := exec.Command(bin, args...)
	// Own process group so Close terminates any child process holding stdout.
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		_ = stdin.Close()
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		_ = stdin.Close()
		_ = stdout.Close()
		return nil, err
	}
	return &pipeConn{cmd: cmd, r: stdout, w: stdin}, nil
}

// pipeConn wraps an exec process's stdin/stdout as a net.Conn for
// httputil.ReverseProxy (supporting both HTTP and WebSocket upgrades).
type pipeConn struct {
	cmd  *exec.Cmd
	r    io.ReadCloser
	w    io.WriteCloser
	once sync.Once
}

func (c *pipeConn) Read(p []byte) (int, error)  { return c.r.Read(p) }
func (c *pipeConn) Write(p []byte) (int, error) { return c.w.Write(p) }

func (c *pipeConn) Close() error {
	c.once.Do(func() {
		_ = c.w.Close()
		_ = c.r.Close()
		if c.cmd.Process != nil {
			_ = syscall.Kill(-c.cmd.Process.Pid, syscall.SIGTERM)
		}
		go func() {
			done := make(chan struct{})
			go func() {
				_ = c.cmd.Wait()
				close(done)
			}()
			select {
			case <-done:
			case <-time.After(500 * time.Millisecond):
				if c.cmd.Process != nil {
					_ = syscall.Kill(-c.cmd.Process.Pid, syscall.SIGKILL)
				}
				<-done
			}
		}()
	})
	return nil
}

type pipeAddr string

func (a pipeAddr) Network() string { return "pipe" }
func (a pipeAddr) String() string  { return string(a) }

func (c *pipeConn) LocalAddr() net.Addr                { return pipeAddr("gbot-server") }
func (c *pipeConn) RemoteAddr() net.Addr               { return pipeAddr("127.0.0.1:6901") }
func (c *pipeConn) SetDeadline(_ time.Time) error      { return nil }
func (c *pipeConn) SetReadDeadline(_ time.Time) error  { return nil }
func (c *pipeConn) SetWriteDeadline(_ time.Time) error { return nil }

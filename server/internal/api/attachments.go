package api

import (
	"fmt"
	"io"
	"net/http"
	"path"
	"strings"
	"unicode/utf8"

	"gbot/internal/store"
)

const maxAttachments = 4

// AttachmentMeta is what the client keeps on a user message after upload.
type AttachmentMeta struct {
	Blob string `json:"blob"`
	Mime string `json:"mime"`
	Name string `json:"name"`
	Size int    `json:"size"`
	Kind string `json:"kind"` // image | video | file
}

func attachmentKind(mime string) string {
	switch {
	case strings.HasPrefix(mime, "image/"):
		return "image"
	case strings.HasPrefix(mime, "video/"):
		return "video"
	default:
		return "file"
	}
}

func allowedAttachmentMIME(mime string) bool {
	switch mime {
	case "image/jpeg", "image/png", "image/webp", "image/gif",
		"video/mp4", "video/webm", "video/quicktime",
		"application/pdf", "text/plain", "text/markdown", "text/csv",
		"application/json", "text/html":
		return true
	default:
		return strings.HasPrefix(mime, "text/")
	}
}

func sniffMIME(name string, head []byte) string {
	mime := http.DetectContentType(head)
	if mime == "application/octet-stream" || mime == "text/plain; charset=utf-8" {
		switch strings.ToLower(path.Ext(name)) {
		case ".jpg", ".jpeg":
			return "image/jpeg"
		case ".png":
			return "image/png"
		case ".webp":
			return "image/webp"
		case ".gif":
			return "image/gif"
		case ".mp4":
			return "video/mp4"
		case ".webm":
			return "video/webm"
		case ".mov":
			return "video/quicktime"
		case ".pdf":
			return "application/pdf"
		case ".md":
			return "text/markdown"
		case ".csv":
			return "text/csv"
		case ".json":
			return "application/json"
		case ".txt":
			return "text/plain"
		}
	}
	if i := strings.IndexByte(mime, ';'); i >= 0 {
		mime = strings.TrimSpace(mime[:i])
	}
	return mime
}

func (s *Server) uploadAttachment(w http.ResponseWriter, r *http.Request) {
	u := userFrom(r)
	if err := r.ParseMultipartForm(store.MaxBlob + (1 << 20)); err != nil {
		writeErr(w, 400, "file too large or missing")
		return
	}
	f, hdr, err := r.FormFile("file")
	if err != nil {
		writeErr(w, 400, "file required")
		return
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, store.MaxBlob+1))
	if err != nil {
		writeErr(w, 400, "could not read file")
		return
	}
	if len(data) == 0 {
		writeErr(w, 400, "empty file")
		return
	}
	if len(data) > store.MaxBlob {
		writeErr(w, 400, "file too large")
		return
	}
	name := path.Base(hdr.Filename)
	if name == "." || name == "/" || name == "" {
		name = "file"
	}
	mime := sniffMIME(name, data)
	if !allowedAttachmentMIME(mime) {
		writeErr(w, 400, "that file type isn't supported")
		return
	}
	id, err := s.Store.AddBlob(r.Context(), &store.Blob{User: u.ID, Mime: mime, Bytes: data})
	if err != nil {
		s.Log.Error("attachment", "err", err)
		writeErr(w, 500, "could not keep the file")
		return
	}
	writeJSON(w, 201, AttachmentMeta{
		Blob: id, Mime: mime, Name: name, Size: len(data), Kind: attachmentKind(mime),
	})
}

// resolveAttachments checks the caller owns each blob and builds message metadata
// plus optional image bytes and file notes for the model.
func (s *Server) resolveAttachments(r *http.Request, ids []string, names map[string]string) (meta []AttachmentMeta, images []store.Blob, notes string, errMsg string) {
	if len(ids) == 0 {
		return nil, nil, "", ""
	}
	if len(ids) > maxAttachments {
		return nil, nil, "", "at most 4 attachments"
	}
	u := userFrom(r)
	var note strings.Builder
	seen := map[string]bool{}
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		b, err := s.Store.Blob(r.Context(), id)
		if err != nil || b.User != u.ID {
			return nil, nil, "", "attachment not found"
		}
		name := strings.TrimSpace(names[id])
		if name == "" {
			name = "file"
		}
		name = path.Base(name)
		if name == "." || name == "/" {
			name = "file"
		}
		m := AttachmentMeta{Blob: b.ID, Mime: b.Mime, Size: len(b.Bytes), Kind: attachmentKind(b.Mime), Name: name}
		meta = append(meta, m)
		switch m.Kind {
		case "image":
			images = append(images, *b)
		case "video":
			note.WriteString("\n[The person attached a video (" + b.Mime + ", " + formatSize(len(b.Bytes)) + "). You can see that it was shared; you cannot watch the video.]")
		default:
			if strings.HasPrefix(b.Mime, "text/") || b.Mime == "application/json" {
				text := string(b.Bytes)
				if !utf8.ValidString(text) {
					note.WriteString("\n[The person attached a file (" + b.Mime + ") that isn't plain text.]")
					break
				}
				if len(text) > 8000 {
					text = truncateUTF8(text, 8000) + "…"
				}
				note.WriteString("\n[Attached file contents (" + b.Mime + "):\n" + text + "\n]")
			} else {
				note.WriteString("\n[The person attached a file (" + b.Mime + ", " + formatSize(len(b.Bytes)) + ").]")
			}
		}
	}
	return meta, images, note.String(), ""
}

func truncateUTF8(s string, n int) string {
	if len(s) <= n {
		return s
	}
	s = s[:n]
	for len(s) > 0 && !utf8.ValidString(s) {
		s = s[:len(s)-1]
	}
	return s
}

func formatSize(n int) string {
	switch {
	case n >= 1<<20:
		return fmt.Sprintf("%.1f MB", float64(n)/float64(1<<20))
	case n >= 1<<10:
		return fmt.Sprintf("%.1f KB", float64(n)/float64(1<<10))
	default:
		return fmt.Sprintf("%d B", n)
	}
}

func placeholderContent(text string, meta []AttachmentMeta) string {
	if text != "" {
		return text
	}
	nImg, nVid, nFile := 0, 0, 0
	for _, m := range meta {
		switch m.Kind {
		case "image":
			nImg++
		case "video":
			nVid++
		default:
			nFile++
		}
	}
	switch {
	case nImg > 0 && nVid == 0 && nFile == 0:
		if nImg == 1 {
			return "Shared a photo"
		}
		return "Shared photos"
	case nVid > 0 && nImg == 0 && nFile == 0:
		if nVid == 1 {
			return "Shared a video"
		}
		return "Shared videos"
	case nFile > 0 && nImg == 0 && nVid == 0:
		if nFile == 1 {
			return "Shared a file"
		}
		return "Shared files"
	default:
		return "Shared attachments"
	}
}

func attachmentsToData(meta []AttachmentMeta) []map[string]any {
	out := make([]map[string]any, 0, len(meta))
	for _, m := range meta {
		out = append(out, map[string]any{
			"blob": m.Blob, "mime": m.Mime, "name": m.Name, "size": m.Size, "kind": m.Kind,
		})
	}
	return out
}

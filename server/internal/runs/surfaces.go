package runs

// A2UI surfaces (show_ui): the bot builds a generic native widget in the chat
// from A2UI v0.9 parts (https://a2ui.org): a glanceable card, a list to
// compare, a choice, or a short form. Nothing the bot writes executes: every
// surface is validated data drawn from our own catalog on web, macOS and
// Android.
//
// Rules (matching apps/android/.../local/Surfaces.kt):
//   - only the parts in surfaceParts, with only their own properties;
//   - every child a part names exists, one is "root", and nothing loops;
//   - an Image url is an https address a tool gave or the person wrote,
//     fetched once through netguard and stored as a blob (gbot-blob:<id>);
//   - a Button either sends an event back to the bot (pausing like ask_user)
//     or opens an allowlisted https link with openUrl;
//   - links in Text are allowlisted in spec["links"].

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"sync"

	"gbot/internal/store"
)

const (
	surfaceMaxParts     = 80
	surfaceMaxText      = 600
	surfaceMaxData      = 16000
	surfaceMaxPictures  = 12
	surfaceMaxTextLinks = 24
	surfaceBlobScheme   = "gbot-blob:"
)

const glanceExample = `{"title":"Weather","components":[` +
	`{"id":"root","component":"Card","child":"c"},` +
	`{"id":"c","component":"Column","children":["top","hero","d1","stats","d2","fc"]},` +
	`{"id":"top","component":"Row","justify":"spaceBetween","align":"center","children":["where","cond"]},` +
	`{"id":"where","component":"Text","text":"Berlin · Today","variant":"h4"},` +
	`{"id":"cond","component":"Badge","text":"Light rain","tone":"cool"},` +
	`{"id":"hero","component":"Row","justify":"spaceBetween","align":"center","children":["tempCol","ic"]},` +
	`{"id":"tempCol","component":"Column","children":["now","hl"]},` +
	`{"id":"now","component":"Text","text":"14°C","variant":"h1"},` +
	`{"id":"hl","component":"Text","text":"Feels like 12° · H 16° / L 9°","variant":"caption"},` +
	`{"id":"ic","component":"Icon","name":"rain","size":"xl"},` +
	`{"id":"d1","component":"Divider"},` +
	`{"id":"stats","component":"Row","children":["s1","s2","s3"]},` +
	`{"id":"s1","component":"Stat","label":"Rain","value":"70%","icon":"drop","weight":1},` +
	`{"id":"s2","component":"Stat","label":"Wind","value":"12 km/h","icon":"wind","weight":1},` +
	`{"id":"s3","component":"Stat","label":"Humidity","value":"78%","icon":"thermometer","weight":1},` +
	`{"id":"d2","component":"Divider"},` +
	`{"id":"fc","component":"List","direction":"horizontal","children":["d_1","d_2","d_3","d_4"]},` +
	`{"id":"d_1","component":"Stat","label":"Tue","value":"16°","detail":"10°","icon":"partlyCloudy"},` +
	`{"id":"d_2","component":"Stat","label":"Wed","value":"19°","detail":"11°","icon":"sun"},` +
	`{"id":"d_3","component":"Stat","label":"Thu","value":"15°","detail":"9°","icon":"rain"},` +
	`{"id":"d_4","component":"Stat","label":"Fri","value":"18°","detail":"10°","icon":"sun"}]}`

const showUIDescription = "Show the person a native widget in the chat, built from A2UI parts. Use it whenever a visual widget reads better than text: any answer taken in " +
	"at a glance (weather, a flight, parcel or train status, a stock or price, a score, a route, an event, a contact, key numbers), " +
	"a list to compare, a choice or a short form. For a list of 2 to 12 things to compare (hotels, products, places) " +
	"just give items. For anything else give components: a flat list where each has an id, a component type and its properties, containers name their children by id, and one has the id \"root\". " +
	"Design a clean, restrained native widget tailored to the data — never a plain box with stacked text lines: pair a hero h1 figure with an Icon and Badge in a Row (justify: spaceBetween, align: center), " +
	"separate sections with Divider, put supporting figures in a Row of Stat items (weight: 1) or a horizontal List, use Progress for percentages/stages, Chart for trends/series, and Tabs for multiple views. Use tone sparingly for real meaning (good/bad/warn/accent). " +
	"Parts (tone is default|accent|warm|cool|good|warn|bad): " +
	"Card{child, tone}; Row{children:[ids], justify: start|center|end|spaceBetween, align: start|center|end}; Column{children:[ids], justify, align}; " +
	"List{children:[ids], direction: vertical|horizontal}; Tabs{tabs:[{title, child}]}; Divider; " +
	"Text{text, variant: h1-h5|body|caption} (h1 is large display text; Text may hold [name](https://…) links); " +
	"Icon{name: sun|partlyCloudy|cloud|rain|storm|snow|fog|wind|moon|drop|thermometer|flight|train|car|location|globe|check|warning|info|clock|calendar|bell|star|heart|flame|bolt|package|cart|payment|trendUp|trendDown|mail|phone|person|users|home|search|spark|arrowForward or {\"path\":\"24x24 svg\"}, size: sm|md|lg|xl, tone}; " +
	"Badge{text, tone, icon}; Stat{label, value, detail, tone, icon, weight}; Progress{value: 0..1 or 0..100, label, caption, tone}; " +
	"Chart{values:[numbers], labels:[strings], variant: line|bar, tone, caption}; Image{url}; " +
	"Button{child: a Text's id, variant: primary|default|borderless, action}; TextField{label, value}; CheckBox{label, value}; " +
	"ChoicePicker{label, options:[{label, value}], value, variant: mutuallyExclusive|multipleSelection}; Slider{label, min, max, value}. " +
	"Put starting values in data and bind inputs to them with {\"path\": \"/name\"}. A button's action is {\"event\": {\"name\": \"book\", \"context\": {\"name\": {\"path\": \"/name\"}}}} " +
	"to get the person's tap and the values back (you wait for it), or {\"functionCall\": {\"call\": \"openUrl\", \"args\": {\"url\": \"https://…\"}}} to open a page. " +
	"Links and pictures must be https addresses exactly as a tool gave them. After a widget, reply in a line or two of prose about what matters; don't repeat every figure. " +
	"Example widget: " + glanceExample

var surfaceCommonProps = map[string]bool{
	"id": true, "component": true, "weight": true, "accessibility": true,
}

var surfaceParts = map[string]map[string]bool{
	"Text":         {"text": true, "variant": true},
	"Image":        {"url": true, "description": true, "fit": true, "variant": true},
	"Icon":         {"name": true, "size": true, "tone": true},
	"Badge":        {"text": true, "tone": true, "icon": true},
	"Stat":         {"label": true, "value": true, "detail": true, "tone": true, "icon": true},
	"Progress":     {"value": true, "label": true, "caption": true, "tone": true},
	"Chart":        {"values": true, "labels": true, "variant": true, "tone": true, "caption": true},
	"Row":          {"children": true, "justify": true, "align": true},
	"Column":       {"children": true, "justify": true, "align": true},
	"List":         {"children": true, "direction": true, "align": true},
	"Card":         {"child": true, "tone": true},
	"Tabs":         {"tabs": true},
	"Divider":      {"axis": true},
	"Button":       {"child": true, "variant": true, "action": true, "checks": true},
	"TextField":    {"label": true, "value": true, "variant": true, "validationRegexp": true, "checks": true},
	"CheckBox":     {"label": true, "value": true, "checks": true},
	"ChoicePicker": {"label": true, "options": true, "value": true, "variant": true, "displayStyle": true, "filterable": true, "checks": true},
	"Slider":       {"label": true, "min": true, "max": true, "value": true, "checks": true},
}

var surfacePureCalls = map[string]bool{
	"and": true, "or": true, "not": true, "email": true, "required": true, "regex": true,
	"length": true, "numeric": true, "formatString": true, "formatNumber": true,
	"formatCurrency": true, "formatDate": true, "pluralize": true,
}

var (
	surfaceIDRe   = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
	surfaceMdLink = regexp.MustCompile(`\[([^\]\n]+)\]\((https://[^)\s]+)\)`)
	surfaceURLRe  = regexp.MustCompile(`https://[^\s<>"'\)\]]+`)
)

// showUIIn is the tool schema for show_ui.
type showUIIn struct {
	Title      string           `json:"title,omitempty" desc:"a short heading for the widget, e.g. 'Weather' or 'Hotels in Darjeeling'"`
	Items      []resultItem     `json:"items,omitempty" desc:"2 to 12 records to compare (hotels, products, places), each taken from a tool answer you have read"`
	Components []map[string]any `json:"components,omitempty" desc:"flat list of A2UI components; each has id, component, and its properties, and one has id 'root'"`
	Data       map[string]any   `json:"data,omitempty" desc:"optional starting values for bound inputs, e.g. {\"name\": \"\"}"`
}

// builtSurface is a validated A2UI surface ready to be posted as an event or
// interactive card.
type builtSurface struct {
	Title       string
	Spec        map[string]any
	Interactive bool
	Dropped     int
}

func (rc *runCtx) putPendingUI(callID string, s builtSurface) {
	rc.mu.Lock()
	defer rc.mu.Unlock()
	if rc.pendingUI == nil {
		rc.pendingUI = map[string]builtSurface{}
	}
	rc.pendingUI[callID] = s
}

func (rc *runCtx) takePendingUI(callID string) (builtSurface, bool) {
	rc.mu.Lock()
	defer rc.mu.Unlock()
	if rc.pendingUI == nil {
		return builtSurface{}, false
	}
	s, ok := rc.pendingUI[callID]
	delete(rc.pendingUI, callID)
	return s, ok
}

func (rc *runCtx) addSurface(s builtSurface) {
	rc.mu.Lock()
	defer rc.mu.Unlock()
	rc.surfaces = append(rc.surfaces, s)
}

func (rc *runCtx) takeSurfaces() []builtSurface {
	rc.mu.Lock()
	defer rc.mu.Unlock()
	out := rc.surfaces
	rc.surfaces = nil
	return out
}

// showUITool queues a non-interactive A2UI surface for the chat. Interactive
// surfaces are paused in approve() and never reach this function; instead
// their answer is returned via kritrim.Respond.
func (r *Runtime) showUITool(ctx context.Context, in showUIIn) (string, error) {
	rc := runFrom(ctx)
	if rc == nil {
		return "", errors.New("no run")
	}
	// When approve() ran, it validated and stashed the surface keyed by callID.
	// If the tool was invoked directly (e.g. in a test), build it now.
	var surf builtSurface
	if s, ok := rc.takeLastApprovedUI(); ok {
		surf = s
	} else {
		raw, err := structToMap(in)
		if err != nil {
			return "", err
		}
		surf, err = r.buildSurface(ctx, rc, raw)
		if err != nil {
			return "", err
		}
	}
	rc.addSurface(surf)
	note := ""
	if surf.Dropped > 0 {
		note = fmt.Sprintf(" (%d image(s) skipped because no tool returned those URLs.)", surf.Dropped)
	}
	return "Shown in the chat. The person can see it now. Reply in a line or two of prose about what matters; don't repeat every figure." + note, nil
}

func (rc *runCtx) setLastApprovedUI(s builtSurface) {
	rc.mu.Lock()
	defer rc.mu.Unlock()
	rc.approvedUI = append(rc.approvedUI, s)
}

func (rc *runCtx) takeLastApprovedUI() (builtSurface, bool) {
	rc.mu.Lock()
	defer rc.mu.Unlock()
	if len(rc.approvedUI) == 0 {
		return builtSurface{}, false
	}
	s := rc.approvedUI[0]
	rc.approvedUI = rc.approvedUI[1:]
	return s, true
}

func structToMap(v any) (map[string]any, error) {
	b, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	var m map[string]any
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, err
	}
	return m, nil
}

// buildSurface validates a show_ui call (either items or components) and
// fetches any allowlisted images through netguard.
func (r *Runtime) buildSurface(ctx context.Context, rc *runCtx, args map[string]any) (builtSurface, error) {
	allowLink := func(u string) bool {
		if rc == nil {
			return true
		}
		return rc.mayShow(u)
	}
	keep := func(u string) string {
		if rc == nil || r == nil || r.store == nil {
			return ""
		}
		id, _ := r.keepImage(ctx, rc, u)
		return id
	}
	return validateSurface(args, allowLink, keep)
}

// validateSurface checks a show_ui argument map against the generic A2UI
// catalog and rules. Exported-style pure helper so unit tests can exercise it
// without a database or network.
func validateSurface(args map[string]any, allowLink func(string) bool, keep func(string) string) (builtSurface, error) {
	if args == nil {
		return builtSurface{}, errors.New(`give components (a list of A2UI parts with one id "root") or items (2 to 12 records to compare)`)
	}
	title := clipSurfaceText(stringVal(args["title"]), 80)

	// Path 1: items shorthand (same rules as show_results, rendered as A2UI Cards).
	if rawItems, hasItems := args["items"]; hasItems && rawItems != nil {
		if list := asSlice(rawItems); len(list) > 0 {
			var in resultsIn
			in.Title = title
			b, _ := json.Marshal(list)
			_ = json.Unmarshal(b, &in.Items)
			set, ok := resultSetFrom(in)
			if !ok {
				return builtSurface{}, errors.New("give at least two items, each with a title, or build it from components")
			}
			// Fetch item thumbnails in parallel.
			var wg sync.WaitGroup
			for i := range set.Items {
				if src := set.Items[i].imageSrc; src != "" {
					wg.Add(1)
					go func(c *resultCard) {
						defer wg.Done()
						c.Image = keep(c.imageSrc)
					}(&set.Items[i])
				}
			}
			wg.Wait()
			return builtSurface{
				Title:       set.Title,
				Spec:        surfaceFromItems(set.Items),
				Interactive: false,
			}, nil
		}
	}

	// Path 2: generic A2UI components list.
	list := asSlice(args["components"])
	if len(list) == 0 {
		return builtSurface{}, errors.New(`give components: a list of parts, each with an id and a component type; one has the id "root"`)
	}
	if len(list) > surfaceMaxParts {
		return builtSurface{}, fmt.Errorf("use at most %d components", surfaceMaxParts)
	}

	parts := make(map[string]map[string]any, len(list))
	order := make([]string, 0, len(list))
	for _, el := range list {
		o, ok := el.(map[string]any)
		if !ok {
			return builtSurface{}, errors.New("each component is an object with an id and a component type")
		}
		id := strings.TrimSpace(stringVal(o["id"]))
		if !surfaceIDRe.MatchString(id) {
			return builtSurface{}, fmt.Errorf("component ids are short names of letters, digits, _ or -; got %q", clipSurfaceText(id, 40))
		}
		if _, dup := parts[id]; dup {
			return builtSurface{}, fmt.Errorf("two components have the id %q", id)
		}
		typ := stringVal(o["component"])
		allowed, ok := surfaceParts[typ]
		if !ok {
			return builtSurface{}, fmt.Errorf("%q is a %q; use a supported A2UI component", id, clipSurfaceText(typ, 40))
		}
		clean := make(map[string]any, len(o))
		for k, v := range o {
			if surfaceCommonProps[k] || allowed[k] {
				if k == "id" {
					clean[k] = id
				} else {
					clean[k] = clipSurfaceStrings(v)
				}
			}
		}
		parts[id] = clean
		order = append(order, id)
	}
	if _, ok := parts["root"]; !ok {
		return builtSurface{}, errors.New(`one component needs the id "root": the outermost part`)
	}

	// Walk from "root": every child must exist, no cycles, drop unreachable parts.
	reached := make([]string, 0, len(order))
	reachedSet := map[string]bool{}
	var walk func(id string, path map[string]bool) error
	walk = func(id string, path map[string]bool) error {
		if path[id] {
			return fmt.Errorf("%q contains itself", id)
		}
		if reachedSet[id] {
			return nil
		}
		reachedSet[id] = true
		reached = append(reached, id)
		p := parts[id]
		children, err := surfaceChildrenOf(id, p)
		if err != nil {
			return err
		}
		next := make(map[string]bool, len(path)+1)
		for k := range path {
			next[k] = true
		}
		next[id] = true
		for _, ch := range children {
			if _, ok := parts[ch]; !ok {
				return fmt.Errorf("%q names a child %q that isn't in components", id, ch)
			}
			if err := walk(ch, next); err != nil {
				return err
			}
		}
		return nil
	}
	if err := walk("root", map[string]bool{}); err != nil {
		return builtSurface{}, err
	}

	// Validate each reachable component before fetching any image.
	interactive := false
	pictures := map[string]string{}
	textLinks := []string{}
	textLinkSeen := map[string]bool{}

	for _, id := range reached {
		p := parts[id]
		typ := stringVal(p["component"])
		switch typ {
		case "Text":
			if s, ok := p["text"].(string); ok {
				for _, u := range extractHttpsLinks(s) {
					if !textLinkSeen[u] && allowLink(u) && len(textLinks) < surfaceMaxTextLinks {
						textLinkSeen[u] = true
						textLinks = append(textLinks, u)
					}
				}
			}
		case "Image":
			u, ok := p["url"].(string)
			u = strings.TrimSpace(u)
			if !ok || u == "" {
				return builtSurface{}, fmt.Errorf("Image %q needs url as an https address written out, not a data path", id)
			}
			pictures[id] = u
		case "Icon":
			name := p["name"]
			ok := false
			if s, isStr := name.(string); isStr && strings.TrimSpace(s) != "" {
				ok = true
			} else if m, isMap := name.(map[string]any); isMap && strings.TrimSpace(stringVal(m["path"])) != "" {
				ok = true
			}
			if !ok {
				return builtSurface{}, fmt.Errorf(`Icon %q needs name: an icon name (e.g. "sun", "rain", "flight") or {"path": "..."}`, id)
			}
		case "Badge":
			if p["text"] == nil {
				return builtSurface{}, fmt.Errorf("Badge %q needs text", id)
			}
		case "Stat":
			if p["label"] == nil || p["value"] == nil {
				return builtSurface{}, fmt.Errorf("Stat %q needs label and value", id)
			}
		case "Progress":
			if p["value"] == nil {
				return builtSurface{}, fmt.Errorf("Progress %q needs value (0 to 1, or 0 to 100)", id)
			}
		case "Chart":
			vals, ok := p["values"].([]any)
			if !ok || len(vals) < 2 || len(vals) > 48 {
				return builtSurface{}, fmt.Errorf("Chart %q needs values: a list of 2 to 48 numbers", id)
			}
			for _, v := range vals {
				if !isNumber(v) {
					return builtSurface{}, fmt.Errorf("Chart %q needs values: a list of 2 to 48 numbers", id)
				}
			}
		case "Button":
			if p["child"] == nil {
				return builtSurface{}, fmt.Errorf("Button %q needs child: the id of a Text with its label", id)
			}
			ev, err := checkSurfaceAction(id, p["action"], allowLink)
			if err != nil {
				return builtSurface{}, err
			}
			if ev {
				interactive = true
			}
		}
		for k, v := range p {
			if k == "action" && typ == "Button" {
				continue
			}
			if err := checkSurfaceCalls(id, v); err != nil {
				return builtSurface{}, err
			}
		}
	}

	// Optional data model.
	var dataObj map[string]any
	if rawData, ok := args["data"]; ok && rawData != nil {
		switch d := rawData.(type) {
		case map[string]any:
			dataObj = d
		case string:
			var m map[string]any
			if err := json.Unmarshal([]byte(d), &m); err != nil || m == nil {
				return builtSurface{}, errors.New(`data is an object of starting values, e.g. {"name": ""}`)
			}
			dataObj = m
		default:
			return builtSurface{}, errors.New(`data is an object of starting values, e.g. {"name": ""}`)
		}
		if b, _ := json.Marshal(dataObj); len(b) > surfaceMaxData {
			return builtSurface{}, fmt.Errorf("data is too big; keep it under %d kB", surfaceMaxData/1000)
		}
	}

	// Fetch images side by side after validation passes.
	type picReq struct{ id, url string }
	var wanted []picReq
	for _, id := range reached {
		if u, ok := pictures[id]; ok && safeLink(u) != "" && len(wanted) < surfaceMaxPictures {
			wanted = append(wanted, picReq{id, u})
		}
	}
	kept := make(map[string]string, len(wanted))
	var mu sync.Mutex
	var wg sync.WaitGroup
	for _, w := range wanted {
		wg.Add(1)
		go func(pr picReq) {
			defer wg.Done()
			if blobID := keep(pr.url); blobID != "" {
				mu.Lock()
				kept[pr.id] = blobID
				mu.Unlock()
			}
		}(w)
	}
	wg.Wait()

	dropped := 0
	outParts := make([]map[string]any, 0, len(reached))
	for _, id := range reached {
		p := parts[id]
		if _, isPic := pictures[id]; isPic {
			if blobID := kept[id]; blobID != "" {
				p["url"] = surfaceBlobScheme + blobID
			} else {
				dropped++
				p = map[string]any{"id": id, "component": "Column", "children": []any{}}
			}
		}
		outParts = append(outParts, p)
	}

	spec := map[string]any{"components": outParts}
	if len(dataObj) > 0 {
		spec["data"] = dataObj
	}
	if len(textLinks) > 0 {
		spec["links"] = textLinks
	}
	return builtSurface{Title: title, Spec: spec, Interactive: interactive, Dropped: dropped}, nil
}

// surfaceFromItems converts checked resultCard items into an A2UI component
// spec matching Surfaces.fromItems on Android.
func surfaceFromItems(items []resultCard) map[string]any {
	var parts []map[string]any
	var cards []any
	add := func(id, typ string, props map[string]any) {
		m := map[string]any{"id": id, "component": typ}
		for k, v := range props {
			m[k] = v
		}
		parts = append(parts, m)
	}

	for i, it := range items {
		if it.Title == "" {
			continue
		}
		var body []any
		tid := fmt.Sprintf("t%d", i)
		add(tid, "Text", map[string]any{"text": it.Title, "variant": "h5"})
		body = append(body, tid)

		if it.Subtitle != "" {
			sid := fmt.Sprintf("s%d", i)
			add(sid, "Text", map[string]any{"text": it.Subtitle, "variant": "caption"})
			body = append(body, sid)
		}
		for j, f := range it.Fields {
			lid := fmt.Sprintf("f%d_%dl", i, j)
			vid := fmt.Sprintf("f%d_%dv", i, j)
			rid := fmt.Sprintf("f%d_%d", i, j)
			add(lid, "Text", map[string]any{"text": f.Label, "variant": "caption"})
			add(vid, "Text", map[string]any{"text": f.Value, "variant": "body", "weight": 1})
			add(rid, "Row", map[string]any{"children": []any{lid, vid}, "align": "center"})
			body = append(body, rid)
		}
		if it.Link != "" && safeLink(it.Link) != "" {
			olid := fmt.Sprintf("ol%d", i)
			oid := fmt.Sprintf("o%d", i)
			add(olid, "Text", map[string]any{"text": "Open"})
			add(oid, "Button", map[string]any{
				"child":   olid,
				"variant": "borderless",
				"action": map[string]any{
					"functionCall": map[string]any{
						"call": "openUrl",
						"args": map[string]any{"url": it.Link},
					},
				},
			})
			body = append(body, oid)
		}
		bid := fmt.Sprintf("b%d", i)
		add(bid, "Column", map[string]any{"children": body, "weight": 1})

		rid := fmt.Sprintf("r%d", i)
		if it.Image != "" && !strings.Contains(it.Image, ":") {
			iid := fmt.Sprintf("i%d", i)
			add(iid, "Image", map[string]any{
				"url":         surfaceBlobScheme + it.Image,
				"description": it.Title,
				"fit":         "cover",
				"variant":     "smallFeature",
			})
			add(rid, "Row", map[string]any{"children": []any{iid, bid}, "align": "center"})
		} else {
			add(rid, "Row", map[string]any{"children": []any{bid}, "align": "center"})
		}
		cid := fmt.Sprintf("c%d", i)
		add(cid, "Card", map[string]any{"child": rid})
		cards = append(cards, cid)
	}
	add("root", "Column", map[string]any{"children": cards})
	return map[string]any{"components": parts}
}

// surfaceAnswerLine formats the person's response to an interactive surface
// card for the bot to read back.
func surfaceAnswerLine(answer string) string {
	answer = strings.TrimSpace(answer)
	if answer == "" {
		return "The person closed it without choosing. Carry on with your best judgement, or ask differently."
	}
	var o map[string]any
	if err := json.Unmarshal([]byte(answer), &o); err != nil || o == nil {
		return "The person answered: " + answer
	}
	name := stringVal(o["event"])
	if ctxObj, ok := o["context"].(map[string]any); ok && len(ctxObj) > 0 {
		b, _ := json.Marshal(ctxObj)
		return fmt.Sprintf("The person tapped %q with %s.", name, string(b))
	}
	return fmt.Sprintf("The person tapped %q.", name)
}

// showSurfaces posts each queued display surface into the chat as an event row.
func (r *Runtime) showSurfaces(ctx context.Context, c convo, b *store.Bot, rc *runCtx) {
	if rc == nil {
		return
	}
	for _, s := range rc.takeSurfaces() {
		title := s.Title
		m := &store.Message{
			BotID:    b.ID,
			GroupID:  c.GroupID,
			ChatUser: c.User,
			Role:     "event",
			Content:  title,
			Data:     map[string]any{"kind": "ui", "title": title, "surface": s.Spec},
		}
		if err := r.store.AddMessage(ctx, m, nil); err != nil {
			r.log.Error("show surface", "err", err)
			continue
		}
		r.chat(c, Event{Type: "message", BotID: b.ID, GroupID: c.GroupID, Data: m})
	}
}

func surfaceChildrenOf(id string, p map[string]any) ([]string, error) {
	var out []string
	if ch := stringVal(p["child"]); ch != "" {
		out = append(out, ch)
	}
	if raw, exists := p["children"]; exists && raw != nil {
		switch c := raw.(type) {
		case []any:
			for _, item := range c {
				s, ok := item.(string)
				if !ok || s == "" {
					return nil, fmt.Errorf("%q lists children by id, as strings", id)
				}
				out = append(out, s)
			}
		case map[string]any:
			cid := stringVal(c["componentId"])
			path := stringVal(c["path"])
			if cid == "" || path == "" {
				return nil, fmt.Errorf("%q's children template needs componentId and path", id)
			}
			out = append(out, cid)
		default:
			return nil, fmt.Errorf("%q lists children as an array of ids", id)
		}
	}
	if stringVal(p["component"]) == "Tabs" {
		tabs, ok := p["tabs"].([]any)
		if !ok || len(tabs) == 0 || len(tabs) > 6 {
			return nil, fmt.Errorf(`Tabs %q needs tabs: a list of 1 to 6 {"title": "...", "child": "id"}`, id)
		}
		for _, t := range tabs {
			o, ok := t.(map[string]any)
			if !ok || o["title"] == nil {
				return nil, fmt.Errorf(`each tab in %q needs a title and child`, id)
			}
			ch := stringVal(o["child"])
			if ch == "" {
				return nil, fmt.Errorf(`each tab in %q needs child: the id of a component`, id)
			}
			out = append(out, ch)
		}
	}
	return out, nil
}

func checkSurfaceAction(id string, raw any, allowLink func(string) bool) (bool, error) {
	a, ok := raw.(map[string]any)
	if !ok {
		return false, fmt.Errorf(`Button %q needs an action: {"event": {"name": ...}} or an openUrl link`, id)
	}
	if ev, ok := a["event"].(map[string]any); ok {
		name := strings.TrimSpace(stringVal(ev["name"]))
		if name == "" || len(name) > 60 {
			return false, fmt.Errorf("Button %q's event needs a short name", id)
		}
		if ctxVal, exists := ev["context"]; exists && ctxVal != nil {
			if _, ok := ctxVal.(map[string]any); !ok {
				return false, fmt.Errorf("Button %q's event context is an object", id)
			}
			if err := checkSurfaceCalls(id, ctxVal); err != nil {
				return false, err
			}
		}
		return true, nil
	}
	call, ok := a["functionCall"].(map[string]any)
	if !ok {
		return false, fmt.Errorf("Button %q's action is an event or a functionCall to openUrl", id)
	}
	if stringVal(call["call"]) != "openUrl" {
		return false, errors.New("buttons can only call openUrl; send an event to get the person's answer")
	}
	args, _ := call["args"].(map[string]any)
	u := strings.TrimSpace(stringVal(args["url"]))
	if safeLink(u) == "" {
		return false, fmt.Errorf("Button %q opens only an https address, written out", id)
	}
	if !allowLink(u) {
		return false, fmt.Errorf("Button %q links to an address no tool gave and the person didn't write; link only to pages you have read", id)
	}
	return false, nil
}

func checkSurfaceCalls(id string, v any) error {
	switch x := v.(type) {
	case map[string]any:
		if call := stringVal(x["call"]); call != "" && !surfacePureCalls[call] {
			return fmt.Errorf("%q calls %s; only a Button's action may open a link", id, call)
		}
		for _, val := range x {
			if err := checkSurfaceCalls(id, val); err != nil {
				return err
			}
		}
	case []any:
		for _, item := range x {
			if err := checkSurfaceCalls(id, item); err != nil {
				return err
			}
		}
	}
	return nil
}

func clipSurfaceStrings(v any) any {
	switch x := v.(type) {
	case string:
		return clipSurfaceText(x, surfaceMaxText)
	case []any:
		out := make([]any, len(x))
		for i, item := range x {
			out[i] = clipSurfaceStrings(item)
		}
		return out
	case map[string]any:
		out := make(map[string]any, len(x))
		for k, val := range x {
			out[k] = clipSurfaceStrings(val)
		}
		return out
	default:
		return v
	}
}

func clipSurfaceText(s string, max int) string {
	s = strings.TrimSpace(s)
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max-1]) + "…"
}

func extractHttpsLinks(text string) []string {
	var out []string
	for _, m := range surfaceMdLink.FindAllStringSubmatch(text, -1) {
		if u := safeLink(m[2]); u != "" {
			out = append(out, u)
		}
	}
	for _, raw := range surfaceURLRe.FindAllString(text, -1) {
		trimmed := strings.TrimRight(raw, ".,;:!?")
		if u := safeLink(trimmed); u != "" {
			out = append(out, u)
		}
	}
	return out
}

func asSlice(v any) []any {
	if v == nil {
		return nil
	}
	if s, ok := v.([]any); ok {
		return s
	}
	// Some models stringify a JSON array into a string.
	if str, ok := v.(string); ok {
		var out []any
		if err := json.Unmarshal([]byte(strings.TrimSpace(str)), &out); err == nil {
			return out
		}
	}
	return nil
}

func stringVal(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

func isNumber(v any) bool {
	switch x := v.(type) {
	case float64, int, int64, json.Number:
		return true
	case string:
		_, err := strconv.ParseFloat(strings.TrimSpace(x), 64)
		return err == nil
	default:
		return false
	}
}

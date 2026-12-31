package api

import (
	"testing"

	"gopkg.in/yaml.v3"
)

// TestOpenAPISpec_ValidYAML parses the embedded spec to guarantee it is
// well-formed YAML with the expected top-level structure. This catches
// syntax errors in the spec at CI time, before users hit /api/docs.
func TestOpenAPISpec_ValidYAML(t *testing.T) {
	var doc map[string]interface{}
	if err := yaml.Unmarshal(openAPISpec, &doc); err != nil {
		t.Fatalf("openapi.yaml is not valid YAML: %v", err)
	}
	if doc["openapi"] == nil {
		t.Fatal("missing top-level 'openapi' version field")
	}
	paths, ok := doc["paths"].(map[string]interface{})
	if !ok || len(paths) == 0 {
		t.Fatal("missing or empty 'paths' section")
	}
	if len(paths) < 40 {
		t.Errorf("expected >= 40 documented paths, got %d", len(paths))
	}
	// Every documented path must have at least one operation with responses.
	for p, raw := range paths {
		ops, ok := raw.(map[string]interface{})
		if !ok {
			t.Errorf("path %s is not an object", p)
			continue
		}
		foundOp := false
		for _, method := range []string{"get", "post", "put", "patch", "delete"} {
			if op, ok := ops[method].(map[string]interface{}); ok {
				foundOp = true
				if op["responses"] == nil {
					t.Errorf("operation %s %s is missing 'responses'", method, p)
				}
			}
		}
		if !foundOp {
			t.Errorf("path %s has no HTTP operations", p)
		}
	}
}

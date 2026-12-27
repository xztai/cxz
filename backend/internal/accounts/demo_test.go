package accounts

import (
	"testing"

	"etheyl.local/backend/internal/config"
)

func TestNewAddress(t *testing.T) {
	demo := Service{cfg: config.Config{DemoMode: true}}
	normal := Service{}
	for _, tt := range []struct {
		input        string
		normal, demo bool
	}{
		{" Test@Example.Test ", true, true},
		{"reader@example.org", true, false},
		{"reader@example.test.net", true, false},
		{"reader@another.example.test", true, false},
		{"@example.test", false, false},
		{"invalid", false, false},
	} {
		if _, ok := demo.newAddress(tt.input); ok != tt.demo {
			t.Errorf("demo: expected valid=%v for %q", tt.demo, tt.input)
		}
		if _, ok := normal.newAddress(tt.input); ok != tt.normal {
			t.Errorf("standard: expected valid=%v for %q", tt.normal, tt.input)
		}
	}
}

package main

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sync"
)

// Firefox native messaging framing: every message is a 32-bit length in
// native byte order (little-endian on every platform the browsers ship on)
// followed by that many bytes of UTF-8 JSON.

const (
	maxIncomingMessage = 8 << 20 // requests from the extension are tiny; refuse anything absurd
	maxOutgoingMessage = 1 << 20 // Firefox and Chrome drop host messages larger than 1 MB
)

func readMessage(r io.Reader) ([]byte, error) {
	var size uint32
	if err := binary.Read(r, binary.LittleEndian, &size); err != nil {
		return nil, err
	}
	if size == 0 {
		return nil, errors.New("empty message")
	}
	if size > maxIncomingMessage {
		return nil, fmt.Errorf("message too large: %d bytes", size)
	}
	buf := make([]byte, size)
	if _, err := io.ReadFull(r, buf); err != nil {
		return nil, err
	}
	return buf, nil
}

type messageWriter struct {
	mu sync.Mutex
	w  io.Writer
}

func (m *messageWriter) write(v any) error {
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	if len(data) > maxOutgoingMessage {
		return fmt.Errorf("response of %d bytes exceeds the 1 MB native messaging limit", len(data))
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := binary.Write(m.w, binary.LittleEndian, uint32(len(data))); err != nil {
		return err
	}
	_, err = m.w.Write(data)
	return err
}

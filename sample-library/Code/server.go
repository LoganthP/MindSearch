package main

import (
	"encoding/json"
	"log"
	"net/http"
	"time"
)

// limiter allows a fixed number of requests per second for each caller.
type limiter struct {
	tokens chan struct{}
}

func newLimiter(perSecond int) *limiter {
	l := &limiter{tokens: make(chan struct{}, perSecond)}
	go func() {
		for range time.Tick(time.Second / time.Duration(perSecond)) {
			select {
			case l.tokens <- struct{}{}:
			default:
			}
		}
	}()
	return l
}

func main() {
	l := newLimiter(20)
	http.HandleFunc("/status", func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-l.tokens:
			json.NewEncoder(w).Encode(map[string]string{"state": "ok"})
		default:
			http.Error(w, "slow down", http.StatusTooManyRequests)
		}
	})
	log.Fatal(http.ListenAndServe("127.0.0.1:9000", nil))
}

package main

import "testing"

func TestShareHostOK(t *testing.T) {
	yes := []string{
		"https://www.facebook.com/marketplace/item/123456789/",
		"https://www.facebook.com/share/1AbCdEf/",
		"https://www.craigslist.org/view/d/raleigh-2014-toyota-camry/r74h5Wfp64pTjgAwS3ymHX",
		"https://raleigh.craigslist.org/cto/d/raleigh-2014-camry/7801234567.html",
		"https://offerup.com/item/detail/abc-123",
		"https://www.cars.com/vehicledetail/03170285-1737-469c-bf93-d1a6796f445d/",
	}
	no := []string{
		"http://www.facebook.com/marketplace/item/1/",     // not https
		"https://facebook.com.evil.example/marketplace/1", // a look-alike host
		"https://evilfacebook.com/marketplace/item/1/",    // not a subdomain
		"https://user@www.facebook.com/marketplace/item/1/",
		"https://www.facebook.com:8443/marketplace/item/1/",
		"https://example.com/",
		"file:///C:/Windows/win.ini",
		"",
	}
	for _, u := range yes {
		if !shareHostOK(u) {
			t.Errorf("refused %s", u)
		}
	}
	for _, u := range no {
		if shareHostOK(u) {
			t.Errorf("accepted %s", u)
		}
	}
}

func TestQueueRead(t *testing.T) {
	a := &Agent{reads: make(chan Command, 1)}
	if ok, why := a.queueRead(Command{ID: 1, Kind: "read", Arg: ptr("https://example.com/x")}); ok || why == "" {
		t.Fatal("a link off the list is refused with a reason")
	}
	if ok, _ := a.queueRead(Command{ID: 2, Kind: "read", Body: ptr("too short")}); ok {
		t.Fatal("too little text is refused")
	}
	if ok, _ := a.queueRead(Command{ID: 3, Kind: "read", Arg: ptr("https://www.facebook.com/marketplace/item/123456789/")}); !ok {
		t.Fatal("a Marketplace link is queued")
	}
	if ok, why := a.queueRead(Command{ID: 4, Kind: "read", Body: ptr("2016 Toyota Camry Hybrid XLE $12,900 98,000 miles")}); ok || why == "" {
		t.Fatal("a full queue says so")
	}
	if got := (<-a.reads).ID; got != 3 {
		t.Fatalf("queued %d", got)
	}
	if ok, _ := a.handle(Command{Kind: "read"}); ok {
		t.Fatal("handle never does a read itself (the loop sends it to the reader)")
	}
}

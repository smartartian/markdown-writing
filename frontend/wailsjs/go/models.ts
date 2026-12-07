export namespace main {
	
	export class AppState {
	    documentDir: string;
	    openDocs: string[];
	
	    static createFrom(source: any = {}) {
	        return new AppState(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.documentDir = source["documentDir"];
	        this.openDocs = source["openDocs"];
	    }
	}
	export class Document {
	    name: string;
	    path: string;
	    size: number;
	    modTime: string;
	    isDir: boolean;
	    children?: Document[];
	
	    static createFrom(source: any = {}) {
	        return new Document(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.path = source["path"];
	        this.size = source["size"];
	        this.modTime = source["modTime"];
	        this.isDir = source["isDir"];
	        this.children = this.convertValues(source["children"], Document);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class IndexSyncReport {
	    added: number;
	    updated: number;
	    removed: number;
	    unchanged: number;
	    elapsedMs: number;
	
	    static createFrom(source: any = {}) {
	        return new IndexSyncReport(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.added = source["added"];
	        this.updated = source["updated"];
	        this.removed = source["removed"];
	        this.unchanged = source["unchanged"];
	        this.elapsedMs = source["elapsedMs"];
	    }
	}
	export class OutlineItem {
	    level: number;
	    text: string;
	    line: number;
	
	    static createFrom(source: any = {}) {
	        return new OutlineItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.level = source["level"];
	        this.text = source["text"];
	        this.line = source["line"];
	    }
	}
	export class OutlineStats {
	    headings: number;
	    codeBlocks: number;
	    listItems: number;
	    chars: number;
	    words: number;
	
	    static createFrom(source: any = {}) {
	        return new OutlineStats(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.headings = source["headings"];
	        this.codeBlocks = source["codeBlocks"];
	        this.listItems = source["listItems"];
	        this.chars = source["chars"];
	        this.words = source["words"];
	    }
	}
	export class OutlineReport {
	    outline: OutlineItem[];
	    stats: OutlineStats;
	
	    static createFrom(source: any = {}) {
	        return new OutlineReport(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.outline = this.convertValues(source["outline"], OutlineItem);
	        this.stats = this.convertValues(source["stats"], OutlineStats);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class RecycleItem {
	    id: number;
	    originalPath: string;
	    storedPath: string;
	    name: string;
	    deletedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new RecycleItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.originalPath = source["originalPath"];
	        this.storedPath = source["storedPath"];
	        this.name = source["name"];
	        this.deletedAt = source["deletedAt"];
	    }
	}
	export class Snippet {
	    html: string;
	
	    static createFrom(source: any = {}) {
	        return new Snippet(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.html = source["html"];
	    }
	}
	export class SearchHit {
	    path: string;
	    title: string;
	    score: number;
	    snippet: Snippet;
	
	    static createFrom(source: any = {}) {
	        return new SearchHit(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.title = source["title"];
	        this.score = source["score"];
	        this.snippet = this.convertValues(source["snippet"], Snippet);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SearchResult {
	    total: number;
	    hits: SearchHit[];
	    elapsedMs: number;
	
	    static createFrom(source: any = {}) {
	        return new SearchResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.total = source["total"];
	        this.hits = this.convertValues(source["hits"], SearchHit);
	        this.elapsedMs = source["elapsedMs"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}


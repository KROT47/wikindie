import type { DefaultSpaceFile } from './defaultSpace.js'

/** Code blocks in common languages. scripts/check-highlight.mjs checks that each one is colored. */
export const defaultCodeExamples: DefaultSpaceFile = {
  relativePath: 'Workspace/Code Examples.md',
  frontmatter: { title: 'Code Examples', icon: 'code' },
  content: `# Code Examples

Code blocks in common languages, to see how they are colored while reading and editing. Open the page in **Edit** to change the language in the corner of a block.

Inline code looks like \`npm run dev\`. It can be **\`bold\`**, *\`italic\`* or a [\`link\`](https://github.com/dexgamedev/wikindie).

## Web

### TypeScript

\`\`\`ts
interface Player {
  id: number
  name: string
  score?: number
}

// Players without a score are left out.
export async function topPlayers(limit = 10): Promise<Player[]> {
  const response = await fetch(\`/api/players?limit=\${limit}\`)
  if (!response.ok) throw new Error('Could not load players')
  const players: Player[] = await response.json()
  return players.filter((player) => player.score !== undefined)
}
\`\`\`

### JavaScript

\`\`\`js
const cache = new Map()

/** Remembers the result of a slow function. */
function memoize(fn) {
  return (key) => {
    if (!cache.has(key)) cache.set(key, fn(key))
    return cache.get(key)
  }
}

console.log(memoize((n) => n ** 2)(12)) // 144
\`\`\`

### TSX

\`\`\`tsx
export function Counter({ start = 0 }: { start?: number }) {
  const [count, setCount] = useState(start)
  return (
    <button className="counter" onClick={() => setCount(count + 1)}>
      Clicked {count} times
    </button>
  )
}
\`\`\`

### HTML

\`\`\`html
<!doctype html>
<html lang="en">
  <head>
    <title>Wikindie</title>
    <link rel="stylesheet" href="/style.css">
  </head>
  <body>
    <!-- The app starts here -->
    <main id="root" class="page">Loading&hellip;</main>
  </body>
</html>
\`\`\`

### CSS

\`\`\`css
:root {
  --accent: #5b6af0;
}

/* Cards stack on a narrow screen. */
@media (max-width: 40rem) {
  .card:hover {
    border: 1px solid var(--accent);
    transform: translateY(-2px);
  }
}
\`\`\`

## General purpose

### Python

\`\`\`python
from dataclasses import dataclass

@dataclass
class Item:
    name: str
    price: float = 0.0

def total(items: list[Item], discount: float = 0.1) -> float:
    """Sum the prices and apply a discount."""
    return sum(item.price for item in items) * (1 - discount)

print(f"Total: {total([Item('Sword', 25.5), Item('Shield', 40)]):.2f}")
\`\`\`

### Go

\`\`\`go
package main

import (
	"fmt"
	"net/http"
)

func main() {
	http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintln(w, "ok") // for the load balancer
	})
	http.ListenAndServe(":8080", nil)
}
\`\`\`

### Rust

\`\`\`rust
#[derive(Debug)]
enum Shape {
    Circle { radius: f64 },
    Square(f64),
}

// Every variant has to be handled.
fn area(shape: &Shape) -> f64 {
    match shape {
        Shape::Circle { radius } => std::f64::consts::PI * radius.powi(2),
        Shape::Square(side) => side * side,
    }
}
\`\`\`

### Java

\`\`\`java
public record Point(int x, int y) {
    /** Distance to another point. */
    public double distanceTo(Point other) {
        return Math.hypot(x - other.x, y - other.y);
    }

    public static void main(String[] args) {
        System.out.println(new Point(0, 0).distanceTo(new Point(3, 4))); // 5.0
    }
}
\`\`\`

### PHP

\`\`\`php
<?php

final class Greeter
{
    public function __construct(private string $name) {}

    public function greet(): string
    {
        return "Hello, {$this->name}!"; // double quotes read variables
    }
}
\`\`\`

## Games

### C#

\`\`\`csharp
using UnityEngine;

public class PlayerMovement : MonoBehaviour
{
    [SerializeField] private float speed = 5f;

    // Runs once per frame.
    private void Update()
    {
        var move = new Vector3(Input.GetAxis("Horizontal"), 0, Input.GetAxis("Vertical"));
        transform.Translate(move * speed * Time.deltaTime);
    }
}
\`\`\`

### C++

\`\`\`cpp
#include <iostream>
#include <vector>

template <typename T>
T sum(const std::vector<T>& values) {
    T result{};
    for (const auto& value : values) result += value;
    return result;
}

int main() {
    std::cout << "Sum: " << sum<int>({1, 2, 3}) << '\\n'; // 6
}
\`\`\`

### GDScript

\`\`\`gdscript
extends CharacterBody2D

@export var speed: float = 300.0

# Runs at a fixed rate.
func _physics_process(_delta: float) -> void:
	velocity.x = Input.get_axis("ui_left", "ui_right") * speed
	move_and_slide()
\`\`\`

### Lua

\`\`\`lua
local inventory = { sword = 1, potion = 3 }

-- Uses one item, if there is any.
local function use(name)
  local count = inventory[name] or 0
  if count == 0 then return false, "no " .. name end
  inventory[name] = count - 1
  return true
end
\`\`\`

### GLSL

\`\`\`glsl
#version 330 core
in vec2 uv;
out vec4 color;
uniform float time;

void main() {
    // A slow color wave.
    vec3 wave = 0.5 + 0.5 * cos(time + uv.xyx + vec3(0.0, 2.0, 4.0));
    color = vec4(wave, 1.0);
}
\`\`\`

## Data and configuration

### SQL

\`\`\`sql
-- Players who bought something this month
SELECT p.nickname, COUNT(*) AS orders, SUM(o.total) AS spent
FROM players AS p
JOIN orders AS o ON o.player_id = p.id
WHERE o.status = 'paid' AND o.created_at >= date_trunc('month', now())
GROUP BY p.nickname
HAVING SUM(o.total) > 10
ORDER BY spent DESC;
\`\`\`

### JSON

\`\`\`json
{
  "name": "wikindie",
  "private": true,
  "workspaces": ["packages/backend", "packages/frontend"],
  "limits": { "upload": 10485760, "guests": null }
}
\`\`\`

### YAML

\`\`\`yaml
services:
  wikindie:
    image: wikindie:latest
    ports:
      - "3000:3000"
    environment:
      NODE_ENV: production # needs WIKINDIE_USER too
    restart: unless-stopped
\`\`\`

### TOML

\`\`\`toml
# Build settings
[package]
name = "example"
version = "1.2.0"
keywords = ["wiki", "markdown"]

[profile.release]
opt-level = 3
debug = false
\`\`\`

### DBML

\`\`\`dbml
Table players [headercolor: #3498DB] {
  id int [pk, increment]
  email varchar(255) [unique, not null, note: 'Used to sign in']
  created_at timestamptz [default: \`now()\`]
}

// One player has many orders.
Ref: orders.player_id > players.id [delete: cascade]
\`\`\`

## Shell and operations

### Bash

\`\`\`bash
#!/usr/bin/env bash
set -euo pipefail

# Keep the last seven backups.
backup="space-$(date +%F).tar.gz"
tar -czf "$backup" ./space
if [ -f "$backup" ]; then
  echo "Saved $backup"
fi
ls -t space-*.tar.gz | tail -n +8 | xargs rm -f
\`\`\`

### PowerShell

\`\`\`powershell
# The five largest files
param([string]$Path = ".")

Get-ChildItem -Path $Path -Recurse -File |
  Sort-Object Length -Descending |
  Select-Object -First 5 Name, @{ Name = "MB"; Expression = { [math]::Round($_.Length / 1MB, 2) } }
\`\`\`

### Dockerfile

\`\`\`dockerfile
FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
# The app listens here.
EXPOSE 3000
CMD ["node", "server.js"]
\`\`\`

### Diff

\`\`\`diff
--- a/config.yaml
+++ b/config.yaml
@@ -1,3 +1,3 @@
 server:
-  port: 8080
+  port: 3000
\`\`\`

## Special cases

### Markdown

\`\`\`\`markdown
## A heading

Text with **bold**, \`code\` and a [link](https://example.com).

\`\`\`js
const nested = true
\`\`\`
\`\`\`\`

### Mermaid

A diagram in the preview, colored source in the editor.

\`\`\`mermaid
flowchart LR
  Idea --> Prototype
  Prototype -->|works| Release
  Prototype -->|fails| Idea
\`\`\`

### No language

\`\`\`
Plain text stays plain.
    Spaces and line breaks are kept.
\`\`\`

### An unknown language

\`\`\`my-language
the tag is kept, and the text stays plain
\`\`\`
`,
}

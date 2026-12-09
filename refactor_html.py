import os
import re

def refactor_html_files(directory):
    for root, dirs, files in os.walk(directory):
        for file in files:
            if file.endswith('.html'):
                filepath = os.path.join(root, file)
                with open(filepath, 'r', encoding='utf-8') as f:
                    content = f.read()

                # Refactor direct synchronous JSON.parse(window.Android.X()) calls
                content = re.sub(
                    r'const\s+(\w+)\s*=\s*JSON\.parse\(window\.Android\.([a-zA-Z0-9_]+)\((.*?)\)\);',
                    r'const \1 = await window.NativeBridge.request("\2", {\3});',
                    content
                )
                
                # Handle ternary versions (e.g. const data = window.Android... ? JSON.parse(...) : null)
                content = re.sub(
                    r'const\s+(\w+)\s*=\s*\(window\.Android\s*&&\s*window\.Android\.([a-zA-Z0-9_]+)\)\s*\n?\s*\?\s*JSON\.parse\(window\.Android\.\2\(\)\)\s*\n?\s*:\s*(.*?);',
                    r'let \1 = \3;\n            if (window.NativeBridge) { \1 = await window.NativeBridge.request("\2", {}); }',
                    content
                )

                # Refactor void calls (e.g. window.Android.performLogin(email, pass))
                content = re.sub(
                    r'window\.Android\.([a-zA-Z0-9_]+)\((.*?)\);',
                    r'window.NativeBridge.send("\1", {\2});',
                    content
                )

                # Refactor if checks (if (window.Android && window.Android.X))
                content = re.sub(
                    r'if\s*\(\s*window\.Android\s*&&\s*window\.Android\.[a-zA-Z0-9_]+\s*\)',
                    r'if (window.NativeBridge)',
                    content
                )
                
                # Refactor if (!window.Android || !window.Android.X)
                content = re.sub(
                    r'if\s*\(\s*!window\.Android\s*\|\|\s*!window\.Android\.[a-zA-Z0-9_]+\s*\)',
                    r'if (!window.NativeBridge)',
                    content
                )

                # Some calls might be in onClick attributes, which is harder, but we'll try to catch them
                # E.g. onclick="window.Android.navigateTo('home')" -> onclick="window.NativeBridge.send('navigateTo', {'home'})"
                # Actually, let's leave simple ones or handle them manually if they break.

                # Now, since we added `await`, the surrounding function needs to be async.
                # In JS, if we just blindly add `await`, we might break non-async functions.
                # Let's see if we can just wrap the script content in an async IIFE or make functions async.
                # A safer approach for this specific app is to modify the script manually if it breaks, 
                # but let's try to make the enclosing function async.
                content = re.sub(
                    r'function\s+([a-zA-Z0-9_]+)\s*\((.*?)\)\s*\{(?=[\s\S]*?await window\.NativeBridge)',
                    r'async function \1(\2) {',
                    content
                )

                with open(filepath, 'w', encoding='utf-8') as f:
                    f.write(content)

refactor_html_files(r'c:\Users\Windows\AndroidStudioProjects\NetShield\app\src\main\assets\screens')
print("HTML refactoring complete.")

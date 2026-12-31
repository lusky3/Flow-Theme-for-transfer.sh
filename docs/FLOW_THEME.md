# Flow - The Modern Theme for transfer.sh

## 🎨 Theme Identity

**Name**: Flow  
**Tagline**: "File Sharing, Beautifully Simplified"  
**Description**: The Flow theme for transfer.sh  
**Version**: 1.0.0  
**License**: Apache-2.0  

## ✨ What is Flow?

Flow is a modern GitHub Pages showcase and web interface theme for transfer.sh. It provides a landing page that showcases the Flow web interface for the transfer.sh file sharing service.

## 🎯 Design Philosophy

Flow embodies the concept of seamless, effortless file sharing - like water flowing smoothly. The design emphasizes:

- **Simplicity** - Clean, uncluttered interface
- **Fluidity** - Smooth animations and transitions
- **Elegance** - Beautiful gradients and modern aesthetics
- **Accessibility** - Works for everyone, everywhere

## 🌈 Visual Identity

### Color Palette

#### Light Mode

- Primary: `#3b82f6` (Blue)
- Gradient: Blue (#3b82f6) → Purple (#8b5cf6)
- Background: `#ffffff` (White)
- Secondary BG: `#f9fafb` (Light Gray)
- Text: `#111827` (Dark Gray)

#### Dark Mode

- Primary: `#60a5fa` (Light Blue)
- Gradient: Light Blue (#60a5fa) → Purple (#a78bfa)
- Background: `#0f172a` (Dark Navy)
- Secondary BG: `#1e293b` (Slate)
- Text: `#f1f5f9` (Light Gray)

### Typography

- **Font Family**: System sans-serif stack (`ui-sans-serif`, `system-ui`, `-apple-system`, `BlinkMacSystemFont`, `Segoe UI`, `Roboto`, `Helvetica Neue`, `Arial`, `sans-serif`)
- **Headings**: Bold, large, high-contrast
- **Body**: Clean, readable, 1.6 line height

### Design Elements

- Gradient icons with blue-to-purple transitions
- Smooth hover effects and animations
- Glass morphism on navigation
- macOS-style browser mockup
- Rounded corners and soft shadows

## 📦 What's Included

### GitHub Pages Site (`docs/`)

- **index.html** - Main landing page
- **styles.css** - Complete styling system
- **script.js** - Interactive features
- **Test suite** - 100% passing tests
- **Validation tools** - Quality assurance

### Key Sections

1. **Hero** - Eye-catching introduction with gradient text
2. **Features** - 6 feature cards with icons
3. **Demo** - Interactive browser mockup
4. **Tech Stack** - Technology showcase
5. **Download** - Clear CTAs and quick start
6. **Footer** - Organized links and resources

### Interactive Features

- ✨ Theme switching (light/dark/system)
- 🎭 Smooth scroll animations
- 📋 Copy-to-clipboard functionality
- 📊 Real-time GitHub stats
- 📱 Fully responsive design

## 🚀 Quick Start

### View Locally

```bash
cd docs
python3 -m http.server 8000
# Visit http://localhost:8000
```

### Deploy to GitHub Pages

1. Enable GitHub Pages in repository settings
2. Set source to "GitHub Actions"
3. Push to main branch
4. Visit: <https://lusky3.github.io/Flow-Theme-for-transfer.sh/>

## 🎨 Customization

### Change Colors

Edit CSS variables in `docs/styles.css`:

```css
:root {
  --color-primary: #3b82f6;
  --gradient-primary: linear-gradient(135deg, #3b82f6 0%, #8b5cf6 100%);
}
```

### Update Content

Edit `docs/index.html`:

- Hero section text
- Feature descriptions
- Tech stack items
- Download links

### Modify Branding

The theme name "Flow" appears in:

- Page title and meta tags
- Navigation logo
- Footer branding
- Copyright notice

## 📊 Performance

- Plain static HTML, CSS, and vanilla JavaScript with no frontend framework bundle on the showcase page
- Lazy-loaded screenshot images (`loading="lazy"`)
- CSS custom properties and Intersection Observer animations

## ♿ Accessibility

- Semantic HTML elements (`nav`, `section`, `footer`)
- ARIA labels on interactive controls (theme toggle and screenshot lightbox)
- Keyboard navigation (`Escape`, `ArrowLeft`, `ArrowRight`) in the screenshot lightbox

## 🧪 Quality Checks

- **Tests**: `npm run test:pages`
- **Validation**: `npm run validate:pages`
- **Browser Support**: Modern evergreen browsers (Chrome, Firefox, Safari, Edge)
- **Mobile**: Responsive layout

## 📱 Responsive Breakpoints

- **Mobile**: < 768px (single column)
- **Tablet**: 768px - 1024px (2 columns)
- **Desktop**: > 1024px (multi-column)

## 🎯 Use Cases

### For Project Maintainers

- Professional landing page for your transfer.sh instance
- Showcase features and capabilities
- Drive downloads and adoption

### For Self-Hosters

- Beautiful interface for your deployment
- Easy customization and branding
- Complete documentation included

### For Developers

- Modern tech stack example
- Clean, maintainable code
- Comprehensive test coverage

## 🔗 Links

- **Live Demo**: <https://lusky3.github.io/Flow-Theme-for-transfer.sh/>
- **Repository**: <https://github.com/lusky3/Flow-Theme-for-transfer.sh>
- **Documentation**: See [GITHUB_PAGES.md](GITHUB_PAGES.md)

## 🤝 Contributing

Flow is open source and welcomes contributions:

- Submit pull requests for bug fixes, documentation updates, and improvements

## 📄 License

Apache License 2.0 - Free to use, modify, and distribute

## 🙏 Credits

- **Icons**: Lucide Icons (inline SVG)
- **Colors**: Tailwind CSS color system
- **Built with**: React 19, Vite 8, Tailwind CSS 4, TypeScript 7

## 🌟 Why "Flow"?

The name "Flow" represents:

- **Smooth Experience** - Like water flowing effortlessly
- **Seamless Sharing** - Files flow from sender to receiver
- **Modern Design** - Flowing gradients and animations
- **Developer Flow** - Getting into the zone with great tools

Flow is more than just a theme - it's a complete experience that makes file sharing beautiful, simple, and enjoyable.

---

### Built with ❤️ for the transfer.sh community

### Flow - File Sharing, Beautifully Simplified

// ============================================================================
//  YOUR CLUB'S DETAILS. This is the file to edit.
//
//  1. Change the text between the quote marks, and save the file.
//  2. In Terminal, in this folder, run:        npm run apply-config
//  3. Refresh the website in your browser.
//
//  Keep the quote marks ' ' and the commas. If something is wrong, the command
//  tells you exactly which line to fix, and changes nothing.
//
//  You can also change the club details later in the admin (Admin > Settings),
//  but running apply-config again writes THIS file's values over them.
//  Projects are different: apply-config only adds projects that are missing.
//  It never changes a project you edited in Admin > Projects.
// ============================================================================

export const settings = {
  club_name: 'Innovation Club',
  tagline: 'Build something worth shipping.',

  // Where you are. The address below is the main campus address from the university's
  // official English website (en.njtech.edu.cn).
  university: 'Nanjing Tech University',
  address: '30 South Puzhu Road, Nanjing 211816, Jiangsu Province, China',
  //   If the club meets on the Xinmofan Road campus instead, use:
  //   address: '5 Xinmofan Road, Nanjing 210009, China',

  // The building and room where you meet, for example 'Building 3, Room 301'. Leave '' to show only the address.
  // Events that have no place of their own happen here (or at the address above if this is empty).
  // Only you know the real room: the university's public website lists campus addresses, not club rooms.
  location: '',

  // Optional: a link to your location in a map app, shown next to the address.
  // Paste the share link from Amap, Baidu Maps or Google Maps. Leave '' for none.
  map_url: '',

  term_label: '',                       // for example 'Fall 2026'. Leave '' to hide.

  // Contact details. Leave '' for any you do not use: empty ones are not shown on the site.
  email: '',
  instagram_url: '',                    // a full link, starting with https://
  github_url: '',                       // a full link, starting with https://
  wechat_id: '',

  // Shown on the About page. A blank line starts a new paragraph.
  about_text: `We are a student-run club where people turn rough ideas into working prototypes: apps, hardware, tools and small businesses.

You join a small team that builds one real thing over the term. Every term ends with a Demo Day where teams show what they shipped.`,

  recruiting_open: true,                // false closes the application form
  auto_accept: false,                   // true skips the officer review step
};

// ----------------------------------------------------------------------------
//  YOUR PROJECTS. They appear on the website in this order.
//    stage:    'Idea', 'Prototype', 'MVP' or 'Launched'
//    tag:      'Web', 'Mobile', 'Hardware', 'AI/ML', 'Business', 'Design', 'Graphics' or 'Other'
//    skills:   what a new member needs. Use the names from the application form's tick boxes
//              (the list is SKILL_OPTIONS in src/constants.js), or the command warns you.
//    capacity: how many new members can still join. 0 hides the "Apply" button.
// ----------------------------------------------------------------------------
export const projects = [
  {
    title: 'RayTracer in C',
    summary: 'A 3D ray tracer written in C that follows rays of light through a scene to draw realistic images.',
    stage: 'Prototype',
    tag: 'Graphics',
    skills: ['C / C++', '3D / CAD'],
    capacity: 2,
    featured: true,                     // true shows it on the homepage
    description: `For every pixel, the program fires a ray into a virtual 3D scene, finds what the ray hits, and works out the colour from light, shadow and surface.

Good next steps for new members: more shapes, reflections and soft shadows, speed-ups such as multithreading, and loading scenes from a file. You will learn vectors, memory management and how rendering really works.`,
  },
  {
    title: 'Medicine Helper Robot',
    summary: 'A robot that helps older people take the right medicine at the right time, designed to be simple and safe to use.',
    stage: 'Prototype',
    tag: 'Hardware',
    skills: ['Hardware', 'Electronics', 'Robotics', 'Python', 'Figma / UX'],
    capacity: 3,
    featured: true,
    description: `Many older people take several medicines a day, and it is easy to miss one or take the wrong one. This project is a robot that helps with that.

The hard part is not only the hardware. It has to be safe, easy to understand and kind to use, so we need people who can build reliable electronics, design simple screens or voice prompts, and test it with real users.`,
  },
  {
    title: 'TireGuard',
    summary: 'An AI banking agent that has to be accurate, explainable and secure.',
    stage: 'Prototype',
    tag: 'AI/ML',
    skills: ['Python', 'Data / AI', 'API Design', 'Finance'],
    capacity: 2,
    featured: true,
    description: `TireGuard is an AI agent for banking. Working with money means mistakes are costly and every answer has to be checkable, so the agent has to be accurate, explainable and secure.

This project needs people who care about Python and AI, API design, and how banks actually work.`,
  },
];

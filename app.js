const API_BASE_URL = window.location.origin;

// DOM Elements
const apiStatusDot = document.getElementById('api-status-dot');
const apiStatusText = document.getElementById('api-status-text');
const indexStatus = document.getElementById('index-status');
const fileUpload = document.getElementById('file-upload');
const fileNameDisplay = document.getElementById('file-name-display');
const uploadBtn = document.getElementById('upload-btn');
const uploadForm = document.getElementById('upload-form');
const uploadStatus = document.getElementById('upload-status');
const uploadedFilesList = document.getElementById('uploaded-files-list');

const tabBtns = document.querySelectorAll('.tab-btn');
const tabPanes = document.querySelectorAll('.tab-pane');

const planForm = document.getElementById('plan-form');
const goalInput = document.getElementById('goal-input');
const durationInput = document.getElementById('duration-input');
const generatePlanBtn = document.getElementById('generate-plan-btn');
const planLoading = document.getElementById('plan-loading');
const planResultContainer = document.getElementById('plan-result-container');
const planContent = document.getElementById('plan-content');
const savePlanBtn = document.getElementById('save-plan-btn');

const chatForm = document.getElementById('chat-form');
const chatInput = document.getElementById('chat-input');
const chatHistory = document.getElementById('chat-history');
const sendChatBtn = document.getElementById('send-chat-btn');

// State
let currentGeneratedPlan = null;
let savedGoals = JSON.parse(localStorage.getItem('zenlearn_goals')) || [];

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    checkSystemStatus();
    setInterval(checkSystemStatus, 10000);
    renderProgressTab();
});

// --- Tab Switching Logic ---
tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
        tabBtns.forEach(b => b.classList.remove('active'));
        tabPanes.forEach(p => p.classList.remove('active'));
        
        btn.classList.add('active');
        const tabId = btn.getAttribute('data-tab');
        document.getElementById(tabId).classList.add('active');
    });
});

// --- File Upload Logic ---
fileUpload.addEventListener('change', (e) => {
    if (e.target.files.length > 0) {
        fileNameDisplay.textContent = e.target.files[0].name;
        uploadBtn.disabled = false;
        uploadStatus.textContent = '';
        uploadStatus.className = 'status-message';
    } else {
        fileNameDisplay.textContent = 'Choose a file...';
        uploadBtn.disabled = true;
    }
});

uploadForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (fileUpload.files.length === 0) return;

    const file = fileUpload.files[0];
    const formData = new FormData();
    formData.append('file', file);

    uploadBtn.disabled = true;
    uploadBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Uploading...';
    uploadStatus.textContent = '';
    uploadStatus.className = 'status-message';

    try {
        const response = await fetch(`${API_BASE_URL}/upload`, {
            method: 'POST',
            body: formData
        });

        const result = await response.json();

        if (response.ok) {
            uploadStatus.textContent = result.message;
            uploadStatus.classList.add('success');
            fileUpload.value = '';
            fileNameDisplay.textContent = 'Choose a file...';
            checkSystemStatus();
        } else {
            uploadStatus.textContent = result.error || 'Upload failed.';
            uploadStatus.classList.add('error');
            uploadBtn.disabled = false;
        }
    } catch (error) {
        uploadStatus.textContent = 'Error connecting to server.';
        uploadStatus.classList.add('error');
        uploadBtn.disabled = false;
    } finally {
        uploadBtn.innerHTML = '<i class="fa-solid fa-upload"></i> Upload & Process';
    }
});

// --- Status Checking Logic ---
async function checkSystemStatus() {
    try {
        const response = await fetch(`${API_BASE_URL}/status`);
        const data = await response.json();

        if (response.ok) {
            apiStatusDot.className = 'status-dot online';
            apiStatusText.textContent = 'API Online';
            
            indexStatus.textContent = data.index_exists ? 'Active' : 'Empty';
            indexStatus.style.color = data.index_exists ? 'var(--success-color)' : 'var(--warning-color)';

            updateUploadedFilesList(data.uploaded_files);
        } else {
            setApiOffline();
        }
    } catch (error) {
        setApiOffline();
    }
}

function setApiOffline() {
    apiStatusDot.className = 'status-dot offline';
    apiStatusText.textContent = 'API Offline';
    indexStatus.textContent = 'Unknown';
    indexStatus.style.color = 'var(--text-muted)';
}

function updateUploadedFilesList(files) {
    if (!files || files.length === 0) {
        uploadedFilesList.innerHTML = '<li class="empty-list">No documents uploaded yet.</li>';
        return;
    }

    uploadedFilesList.innerHTML = '';
    files.forEach(file => {
        const li = document.createElement('li');
        li.textContent = file;
        uploadedFilesList.appendChild(li);
    });
}

// --- Study Plan Logic ---
planForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const goal = goalInput.value.trim();
    const duration = durationInput.value.trim();
    
    if (!goal || !duration) return;

    generatePlanBtn.disabled = true;
    generatePlanBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Generating...';
    planLoading.classList.remove('hidden');
    planResultContainer.classList.add('hidden');

    try {
        const response = await fetch(`${API_BASE_URL}/plan`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ goal, duration })
        });

        const result = await response.json();

        if (response.ok) {
            if (result.plan && Array.isArray(result.plan)) {
                // Store in memory for saving
                currentGeneratedPlan = {
                    id: Date.now().toString(),
                    goal: goal,
                    duration: duration,
                    tasks: result.plan.map(item => ({ ...item, completed: false }))
                };
                
                let planHtml = '<div style="display:flex; flex-direction:column; gap:16px;">';
                currentGeneratedPlan.tasks.forEach(item => {
                    const time = item.week ? `Week ${item.week}` : (item.day ? `Day ${item.day}` : 'Task');
                    planHtml += `
                    <div class="plan-item">
                        <h4>${time}: ${item.topic}</h4>
                        <p>${item.description}</p>
                        <small><i class="fa-solid fa-book"></i> Resources: ${item.resources}</small>
                    </div>`;
                });
                planHtml += '</div>';
                planContent.innerHTML = planHtml;
                savePlanBtn.style.display = 'flex';
            } else {
                currentGeneratedPlan = null;
                savePlanBtn.style.display = 'none';
                planContent.innerHTML = marked.parse(result.plan || result.study_plan || result.response || "Plan generated, but no text was returned.");
            }
            planResultContainer.classList.remove('hidden');
        } else {
            planContent.innerHTML = `<p style="color: var(--error-color)">Error: ${result.error || 'Failed to generate plan.'}</p>`;
            planResultContainer.classList.remove('hidden');
            savePlanBtn.style.display = 'none';
        }
    } catch (error) {
        planContent.innerHTML = `<p style="color: var(--error-color)">Error connecting to server. Is the API running?</p>`;
        planResultContainer.classList.remove('hidden');
        savePlanBtn.style.display = 'none';
    } finally {
        generatePlanBtn.disabled = false;
        generatePlanBtn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> Generate Plan';
        planLoading.classList.add('hidden');
    }
});

// Save Plan to Progress
savePlanBtn.addEventListener('click', () => {
    if (!currentGeneratedPlan) return;
    
    savedGoals.push(currentGeneratedPlan);
    localStorage.setItem('zenlearn_goals', JSON.stringify(savedGoals));
    
    savePlanBtn.innerHTML = '<i class="fa-solid fa-check"></i> Saved!';
    savePlanBtn.disabled = true;
    
    renderProgressTab();
    
    setTimeout(() => {
        savePlanBtn.innerHTML = '<i class="fa-solid fa-bookmark"></i> Save to Progress';
        savePlanBtn.disabled = false;
        
        // Auto switch to progress tab
        document.querySelector('[data-tab="progress-tab"]').click();
    }, 1000);
});

// --- Chat Logic ---
chatForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const question = chatInput.value.trim();
    if (!question) return;

    appendChatMessage(question, 'user-message');
    chatInput.value = '';
    
    chatInput.disabled = true;
    sendChatBtn.disabled = true;
    sendChatBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';

    try {
        const response = await fetch(`${API_BASE_URL}/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ question })
        });

        const result = await response.json();

        if (response.ok) {
            const answer = result.answer || result.response || "I couldn't find an answer.";
            appendChatMessage(answer, 'bot-message', true);
        } else {
            appendChatMessage(`Error: ${result.error || 'Failed to get response.'}`, 'bot-message');
        }
    } catch (error) {
        appendChatMessage('Error connecting to server. Is the API running?', 'bot-message');
    } finally {
        chatInput.disabled = false;
        sendChatBtn.disabled = false;
        sendChatBtn.innerHTML = '<i class="fa-solid fa-paper-plane"></i>';
        chatInput.focus();
    }
});

function appendChatMessage(text, className, isMarkdown = false) {
    const msgDiv = document.createElement('div');
    msgDiv.className = `chat-message ${className}`;
    
    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    avatar.innerHTML = className === 'user-message' ? '<i class="fa-solid fa-user"></i>' : '<i class="fa-solid fa-seedling"></i>';
    
    const content = document.createElement('div');
    content.className = 'msg-content';
    
    if (isMarkdown && className === 'bot-message') {
        content.innerHTML = marked.parse(text);
        content.classList.add('markdown-content');
    } else {
        content.textContent = text;
    }
    
    msgDiv.appendChild(avatar);
    msgDiv.appendChild(content);
    
    chatHistory.appendChild(msgDiv);
    chatHistory.scrollTop = chatHistory.scrollHeight;
}

// --- Progress Logic ---
function renderProgressTab() {
    const goalsContainer = document.getElementById('progress-goals-container');
    const emptyProgress = document.getElementById('empty-progress');
    
    if (savedGoals.length === 0) {
        emptyProgress.style.display = 'flex';
        Array.from(goalsContainer.children).forEach(child => {
            if (child.id !== 'empty-progress') child.remove();
        });
        updateProgressStats();
        return;
    }
    
    emptyProgress.style.display = 'none';
    
    Array.from(goalsContainer.children).forEach(child => {
        if (child.id !== 'empty-progress') child.remove();
    });
    
    savedGoals.forEach((goal, goalIndex) => {
        const completedTasks = goal.tasks.filter(t => t.completed).length;
        const totalTasks = goal.tasks.length;
        const pct = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
        
        const goalEl = document.createElement('div');
        goalEl.className = 'goal-card';
        
        let tasksHtml = '';
        goal.tasks.forEach((task, taskIndex) => {
            const time = task.week ? `Week ${task.week}` : (task.day ? `Day ${task.day}` : 'Task');
            tasksHtml += `
            <div class="task-item ${task.completed ? 'completed' : ''}" data-goal="${goalIndex}" data-task="${taskIndex}">
                <div class="task-checkbox ${task.completed ? 'checked' : ''}">
                    <i class="fa-solid fa-check"></i>
                </div>
                <div class="task-info">
                    <div class="task-topic">${time}: ${task.topic}</div>
                    <div class="task-desc">${task.description}</div>
                </div>
            </div>`;
        });
        
        goalEl.innerHTML = `
            <div class="goal-card-header">
                <h4><i class="fa-solid fa-bullseye"></i> ${goal.goal}</h4>
                <div class="goal-meta">
                    <span><i class="fa-regular fa-clock"></i> ${goal.duration}</span>
                </div>
            </div>
            <div class="goal-progress-bar">
                <div class="goal-progress-fill" style="width: ${pct}%"></div>
            </div>
            <div class="goal-tasks-list">
                ${tasksHtml}
            </div>
            <div class="goal-card-footer">
                <div class="goal-pct">${pct}% Completed</div>
                <button class="delete-goal-btn" data-goal="${goalIndex}">
                    <i class="fa-solid fa-trash"></i> Remove
                </button>
            </div>
        `;
        
        goalsContainer.appendChild(goalEl);
    });
    
    // Checkbox click listeners
    document.querySelectorAll('.task-item').forEach(item => {
        item.addEventListener('click', () => {
            const goalIndex = item.getAttribute('data-goal');
            const taskIndex = item.getAttribute('data-task');
            
            savedGoals[goalIndex].tasks[taskIndex].completed = !savedGoals[goalIndex].tasks[taskIndex].completed;
            localStorage.setItem('zenlearn_goals', JSON.stringify(savedGoals));
            renderProgressTab();
        });
    });
    
    // Delete button click listeners
    document.querySelectorAll('.delete-goal-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const goalIndex = btn.getAttribute('data-goal');
            savedGoals.splice(goalIndex, 1);
            localStorage.setItem('zenlearn_goals', JSON.stringify(savedGoals));
            renderProgressTab();
        });
    });
    
    updateProgressStats();
}

function updateProgressStats() {
    let totalGoals = savedGoals.length;
    let totalTasks = 0;
    let completedTasks = 0;
    
    savedGoals.forEach(goal => {
        totalTasks += goal.tasks.length;
        completedTasks += goal.tasks.filter(t => t.completed).length;
    });
    
    const pct = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
    
    document.getElementById('stat-total-goals').textContent = totalGoals;
    document.getElementById('stat-total-tasks').textContent = totalTasks;
    document.getElementById('stat-completed-tasks').textContent = completedTasks;
    document.getElementById('stat-completion-pct').textContent = `${pct}%`;
    
    document.getElementById('overall-pct-text').textContent = `${pct}%`;
    document.getElementById('overall-progress-fill').style.width = `${pct}%`;
}

// Content script to handle website blocking
class FocusGuard {
    constructor() {
        this.isActive = false;
        this.allowedSite = '';
        this.currentTask = '';
        this.timerEndTime = null;
        this.blockOverlay = null;
        this.currentDomain = window.location.hostname;
        this.timerUpdateInterval = null;
        
        this.init();
    }

    async init() {
        // Load initial state
        await this.loadState();
        
        // Listen for messages from popup
        chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
            this.handleMessage(message);
        });
        
        // Check if current site should be blocked
        this.checkAndBlock();
        
        // Monitor for navigation changes (for SPAs)
        this.observeNavigation();
    }

    async loadState() {
        try {
            const data = await chrome.storage.local.get(['isActive', 'allowedSite', 'currentTask', 'timerEndTime']);
            this.isActive = data.isActive || false;
            this.allowedSite = data.allowedSite || '';
            this.currentTask = data.currentTask || '';
            this.timerEndTime = data.timerEndTime || null;
        } catch (error) {
            console.error('Error loading state:', error);
        }
    }

    handleMessage(message) {
        switch (message.action) {
            case 'activate':
                this.isActive = true;
                this.checkAndBlock();
                break;
            case 'deactivate':
                this.isActive = false;
                this.removeBlock();
                this.stopTimerDisplay();
                break;
            case 'updateAllowedSite':
                this.allowedSite = message.allowedSite;
                this.checkAndBlock();
                break;
            case 'updateTask':
                this.currentTask = message.task;
                this.updateTaskDisplay();
                break;
            case 'updateState':
                this.isActive = message.isActive || false;
                this.allowedSite = message.allowedSite || '';
                this.currentTask = message.currentTask || '';
                this.timerEndTime = message.timerEndTime || null;
                this.checkAndBlock();
                break;
        }
    }

    checkAndBlock() {
        if (!this.isActive) {
            this.removeBlock();
            return;
        }

        const shouldBlock = this.allowedSite && this.currentDomain !== this.allowedSite;
        
        if (shouldBlock) {
            this.showBlockOverlay();
        } else {
            this.removeBlock();
        }
    }

    showBlockOverlay() {
        // Remove existing overlay
        this.removeBlock();
        
        // Create overlay
        this.blockOverlay = document.createElement('div');
        this.blockOverlay.id = 'focusguard-overlay';
        this.blockOverlay.innerHTML = `
            <div class="focusguard-content">
                ${this.currentTask ? `<div class="focusguard-task">${this.escapeHtml(this.currentTask)}</div>` : ''}
                ${this.timerEndTime ? `<div class="focusguard-timer" id="focusguard-timer">00:00:00</div>` : ''}
            </div>
        `;
        
        // Add to page
        document.documentElement.appendChild(this.blockOverlay);
        
        // Hide the actual page content
        document.body.style.display = 'none';
        
        // Start timer display if timer is active
        if (this.timerEndTime) {
            this.startTimerDisplay();
        }
    }

    removeBlock() {
        this.stopTimerDisplay();
        
        if (this.blockOverlay) {
            this.blockOverlay.remove();
            this.blockOverlay = null;
        }
        
        // Restore page content
        if (document.body) {
            document.body.style.display = '';
        }
    }

    updateTaskDisplay() {
        if (this.blockOverlay) {
            const taskElement = this.blockOverlay.querySelector('.focusguard-task');
            if (taskElement && this.currentTask) {
                taskElement.textContent = this.currentTask;
            } else if (this.currentTask) {
                // Add task element if it doesn't exist
                const content = this.blockOverlay.querySelector('.focusguard-content');
                const timerDiv = content.querySelector('.focusguard-timer');
                const taskDiv = document.createElement('div');
                taskDiv.className = 'focusguard-task';
                taskDiv.textContent = this.currentTask;
                if (timerDiv) {
                    content.insertBefore(taskDiv, timerDiv);
                } else {
                    content.appendChild(taskDiv);
                }
            }
        }
    }
    
    // Timer display methods
    startTimerDisplay() {
        this.stopTimerDisplay(); // Clear any existing interval
        this.timerUpdateInterval = setInterval(() => {
            this.updateTimerDisplay();
        }, 1000);
        this.updateTimerDisplay(); // Update immediately
    }
    
    stopTimerDisplay() {
        if (this.timerUpdateInterval) {
            clearInterval(this.timerUpdateInterval);
            this.timerUpdateInterval = null;
        }
    }
    
    async updateTimerDisplay() {
        if (!this.blockOverlay || !this.timerEndTime) return;
        
        const timerElement = this.blockOverlay.querySelector('#focusguard-timer');
        if (!timerElement) return;
        
        try {
            const now = Date.now();
            const remainingTime = Math.max(0, this.timerEndTime - now);
            
            if (remainingTime <= 0) {
                timerElement.textContent = '00:00:00';
                this.stopTimerDisplay();
                return;
            }
            
            const totalSeconds = Math.floor(remainingTime / 1000);
            const hours = Math.floor(totalSeconds / 3600);
            const minutes = Math.floor((totalSeconds % 3600) / 60);
            const seconds = totalSeconds % 60;
            
            timerElement.textContent = `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
            
        } catch (error) {
            console.error('Error updating timer display:', error);
        }
    }

    observeNavigation() {
        // For SPAs that change URL without full page reload
        let lastUrl = location.href;
        new MutationObserver(() => {
            const url = location.href;
            if (url !== lastUrl) {
                lastUrl = url;
                this.currentDomain = new URL(url).hostname;
                setTimeout(() => this.checkAndBlock(), 100);
            }
        }).observe(document, { subtree: true, childList: true });
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }
}

// Initialize when DOM is ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        new FocusGuard();
    });
} else {
    new FocusGuard();
}

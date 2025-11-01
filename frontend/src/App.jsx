import { useState } from 'react'
import './App.css'

function App() {
  const [url, setUrl] = useState('')

  const handleSubmit = (e) => {
    e.preventDefault()
    // Handle URL submission here
    console.log('Submitted URL:', url)
  }

  return (
    <div className="app-container">
      <div className="glass-card">
        <form onSubmit={handleSubmit} className="url-form">
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="Enter URL here..."
            className="url-input"
            required
          />
          <button type="submit" className="submit-button">
            Submit
          </button>
        </form>
      </div>
    </div>
  )
}

export default App
